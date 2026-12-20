// Unit checks for the anchor's trust boundaries: sealed payees, session tokens, transaction ids.
// node --test test/   (Node 23.6+ runs TypeScript directly)
import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair } from "@stellar/stellar-sdk";

process.env.ANCHOR_SECRET ??= Keypair.random().secret();
const { newTxId, signJwt, txIdValid, verifyJwt, verifySession } = await import("../src/lib/anchor.ts");
const { openBox, openPayee, payeeHash, sealPayee } = await import("../src/lib/seal.ts");

const alice = Keypair.random().publicKey(), bob = Keypair.random().publicKey();
const bearer = (t: string) => new Request("https://x/", { headers: { authorization: `Bearer ${t}` } });

test("a sealed payee opens only with its own hash", () => {
  const { hash, box } = sealPayee("DE89 3704 0044 0532 0130 00", "id-w");
  assert.deepEqual(openBox(box), { payee: "DE89 3704 0044 0532 0130 00", ref: "id-w" });
  assert.equal(openPayee(box, hash), "DE89 3704 0044 0532 0130 00");
  assert.equal(openPayee(box, payeeHash("someone else")), null);
  const bad = Buffer.from(box); bad[bad.length - 1] ^= 1;
  assert.equal(openBox(bad), null, "a tampered box does not open");
  assert.throws(() => sealPayee("a\nref"), "a payee cannot smuggle a ref");
});

test("session tokens: signature, expiry, kind", () => {
  const t = signJwt({ sub: alice }, 60, "https://x");
  assert.equal(verifyJwt(t)?.sub, alice);
  const [h, b, s] = t.split(".");
  const forged = Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(b, "base64url").toString()), sub: bob })).toString("base64url");
  assert.equal(verifyJwt(`${h}.${forged}.${s}`), null, "changing the account breaks the signature");
  assert.equal(verifyJwt(signJwt({ sub: alice }, -1, "https://x")), null, "expired");
  assert.equal(verifyJwt(signJwt({ sub: alice, typ: "quote" }, 60, "https://x")), null, "a quote is not a session");
  assert.ok(verifySession(bearer(t)));
  assert.equal(verifySession(bearer(signJwt({ sub: alice, txid: "x" }, 60, "https://x"))), null, "an interactive URL token is not a session");
});

test("transaction ids are bound to their account and kind", () => {
  const d = newTxId(alice), w = newTxId(alice, "withdrawal");
  assert.ok(txIdValid(d, alice) && txIdValid(w, alice));
  assert.ok(!txIdValid(d, bob) && !txIdValid(w, bob), "another account cannot read them");
  assert.ok(!txIdValid(`${d}-w`, alice), "a deposit id cannot be turned into a withdrawal");
  assert.ok(!txIdValid(w.slice(0, -2), alice), "nor the other way round");
});

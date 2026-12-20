// A sealed juror vote must hash exactly as the contract's commitment() does (checked against
// vote_commitment on testnet when this was written: 18c9e1e3… for these inputs' shape).
import assert from "node:assert/strict";
import { test } from "node:test";
import { createHash } from "node:crypto";
import { Address, Keypair } from "@stellar/stellar-sdk";

const { voteCommitment } = await import("../src/lib/ramp.ts");

test("commitment = sha256(arbiter ScVal XDR || id u64 BE || vote byte || salt)", () => {
  const a = Keypair.random().publicKey(), salt = Buffer.alloc(32, 7);
  const id = Buffer.alloc(8); id.writeBigUInt64BE(42n);
  const want = createHash("sha256").update(Buffer.concat([Address.fromString(a).toScVal().toXDR(), id, Buffer.from([1]), salt])).digest();
  assert.deepEqual(voteCommitment(a, 42n, true, salt), want);
  assert.notDeepEqual(voteCommitment(a, 42n, false, salt), want);
  assert.notDeepEqual(voteCommitment(a, 43n, true, salt), want);
});

// Live check of the Trustless Work path: sign in as a buyer, open a demo escrow, prove, release.
//   node scripts/tw-e2e.ts [https://titian-six.vercel.app]
import fs from "node:fs";
import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";
for (const l of fs.readFileSync(new URL("../../.secrets.env", import.meta.url), "utf8").trim().split("\n")) { const [k, v] = l.split(/=(.*)/s); process.env[k] ??= v; }
const { PASSPHRASE } = await import("../src/lib/config.ts");
const base = process.argv[2] ?? "https://titian-six.vercel.app";
const buyer = Keypair.fromSecret(process.env.ARB2_SECRET!);
const ch = await (await fetch(`${base}/auth?account=${buyer.publicKey()}`)).json();
const tx = TransactionBuilder.fromXDR(ch.transaction, PASSPHRASE); tx.sign(buyer);
const { token } = await (await fetch(`${base}/auth`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transaction: tx.toXDR() }) })).json();
const post = async (b: object) => { const r = await fetch(`${base}/api/escrow`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...b, token }) }); const j = await r.json(); if (!r.ok) throw new Error(j.error); return j; };
const o = await post({ action: "open", usdc: 2 });
console.log("opened", o.escrow, o.fiatDue, o.currency, "to", o.payee, o.txs);
const v = await (await fetch(`${base}/api/escrow?escrow=${o.escrow}&seller=${o.seller}`)).json();
console.log("check", v.check, "rail", v.rail);
const p = await post({ action: "prove", escrow: o.escrow });
console.log("proved and released", p);

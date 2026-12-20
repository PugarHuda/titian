// Plays a SEP-6 wallet (no web page involved): SEP-10 -> GET /deposit, which reserves a seller's
// USDC and returns their bank details -> the buyer pays and proves -> completed; then
// GET /withdraw -> USDC to the anchor with the memo -> listed -> a buyer pays -> completed.
// Public HTTP only, no keys of Titian's. usage: node scripts/sep6-wallet.ts <site>
import { Asset, BASE_FEE, Horizon, Keypair, Memo, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

const base = process.argv[2] ?? "http://localhost:3100";
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const toml = await (await fetch(`${base}/.well-known/stellar.toml`)).text();
const get = (k: string) => toml.match(new RegExp(`${k} = "([^"]+)"`))![1];
const AUTH = get("WEB_AUTH_ENDPOINT"), S6 = get("TRANSFER_SERVER");
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function account(withUsdc: string | null) {
  const kp = Keypair.random();
  await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
  const t = new TransactionBuilder(await horizon.loadAccount(kp.publicKey()), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.changeTrust({ asset: USDC }));
  if (withUsdc) t.addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: "500", destination: kp.publicKey(), destAsset: USDC, destAmount: withUsdc }));
  const tx = t.setTimeout(60).build();
  tx.sign(kp);
  await horizon.submitTransaction(tx);
  return kp;
}

async function signIn(kp: Keypair) {
  const ch = await (await fetch(`${AUTH}?account=${kp.publicKey()}`)).json();
  const tx = TransactionBuilder.fromXDR(ch.transaction, Networks.TESTNET);
  tx.sign(kp);
  return (await (await fetch(AUTH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transaction: tx.toXDR() }) })).json()).token as string;
}

const wallet = await account("10");
const jwt = await signIn(wallet);
const h = { authorization: `Bearer ${jwt}` };
const tx = async (id: string) => (await (await fetch(`${S6}/transaction?id=${id}`, { headers: h })).json()).transaction;

// deposit: 5 USDC paid in EUR over SEPA
const d = await (await fetch(`${S6}/deposit?asset_code=USDC&account=${wallet.publicKey()}&funding_method=SEPA&amount=5`, { headers: h })).json();
console.log("deposit:", d.id, "|", d.how);
const intentId = Number(String(d.extra_info?.message).match(/order #(\d+)/)?.[1]);
const pr = await (await fetch(`${base}/api/prove-demo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ intentId }) })).json();
console.log("proof settled:", pr.ok, pr.hash ?? pr.error);
const dep = await tx(d.id);
console.log("deposit status:", dep.status, dep.amount_in, "->", dep.amount_out, "USDC");

// withdraw: 5 USDC to a Pix key
const payee = `pix:sep6-${Date.now()}@titian.demo`;
const w = await (await fetch(`${S6}/withdraw?asset_code=USDC&funding_method=PIX&dest=${encodeURIComponent(payee)}&amount=5`, { headers: h })).json();
console.log("withdraw:", w.id, w.account_id?.slice(0, 6), w.memo_type);
const pay = new TransactionBuilder(await horizon.loadAccount(wallet.publicKey()), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
  .addOperation(Operation.payment({ destination: w.account_id, asset: USDC, amount: "5" }))
  .addMemo(Memo.hash(Buffer.from(w.memo, "base64").toString("hex")))
  .setTimeout(60).build();
pay.sign(wallet);
console.log("paid:", (await horizon.submitTransaction(pay)).hash);
let s = await tx(w.id);
for (let k = 0; k < 20 && s.status === "pending_user_transfer_start"; k++) { await sleep(3000); s = await tx(w.id); }
console.log("withdraw status:", s.status, "|", s.message);
const buyer = await account(null);
const res = await (await fetch(`${base}/api/reserve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: await signIn(buyer), offerId: Number(String(s.more_info_url).split("/r/o")[1]), amount: "5" }) })).json();
if (res.error) throw new Error(res.error);
const pr2 = await (await fetch(`${base}/api/prove-demo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ intentId: res.intentId }) })).json();
console.log(`buyer paid ${res.fiatDue} ${res.currency} to ${res.payee}, proof settled:`, pr2.ok);
const fin = await tx(w.id);
console.log("withdraw status:", fin.status, fin.amount_out, fin.amount_out_asset);
const list = (await (await fetch(`${S6}/transactions?asset_code=USDC`, { headers: h })).json()).transactions;
console.log("history:", list.map((t: { kind: string; status: string }) => `${t.kind}:${t.status}`).join(", "));
if (dep.status !== "completed" || fin.status !== "completed" || res.payee !== payee) process.exitCode = 1;

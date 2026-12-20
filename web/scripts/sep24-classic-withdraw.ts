// Plays a classic SEP-24 wallet withdrawing: it only knows "send USDC to withdraw_anchor_account
// with withdraw_memo". SEP-10 -> withdraw/interactive -> the page's classic option -> poll for
// the payment instructions -> USDC payment with the memo -> poll until the payout is listed ->
// a local buyer pays the user's account and proves it -> poll until completed.
// Public HTTP only, no keys of Titian's. usage: node scripts/sep24-classic-withdraw.ts <site>
import { Asset, BASE_FEE, Horizon, Keypair, Memo, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

const base = process.argv[2] ?? "http://localhost:3100";
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const toml = await (await fetch(`${base}/.well-known/stellar.toml`)).text();
const get = (k: string) => toml.match(new RegExp(`${k} = "([^"]+)"`))![1];
const AUTH = get("WEB_AUTH_ENDPOINT"), S24 = get("TRANSFER_SERVER_SEP0024");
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
const f = new FormData(); f.set("asset_code", "USDC");
const inter = await (await fetch(`${S24}/transactions/withdraw/interactive`, { method: "POST", headers: { authorization: `Bearer ${jwt}` }, body: f })).json();
const status = async () => (await (await fetch(`${S24}/transaction?id=${inter.id}`, { headers: { authorization: `Bearer ${jwt}` } })).json()).transaction;
console.log("interactive:", inter.type, "| status:", (await status()).status);

// what the user does on the page: pick the classic option, enter the account buyers pay
const token = new URL(inter.url).searchParams.get("token");
const payee = `pix:classic-${Date.now()}@titian.demo`;
const ci = await (await fetch(`${base}/api/withdraw-classic`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ withdraw: token, currency: "BRL", payee, amount: "5" }) })).json();
if (ci.error) throw new Error(ci.error);
const again = await fetch(`${base}/api/withdraw-classic`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ withdraw: token, currency: "BRL", payee: "pix:someone-else@x", amount: "5" }) });
console.log("second payee for the same withdrawal:", again.status, "(409 expected)");

// what the wallet does: read the instructions from /transaction and pay
let s = await status();
console.log("status:", s.status, s.withdraw_anchor_account?.slice(0, 6), s.withdraw_memo_type, s.amount_in);
if (s.status !== "pending_user_transfer_start" || s.withdraw_memo !== ci.memo) throw new Error("no payment instructions");
const pay = new TransactionBuilder(await horizon.loadAccount(wallet.publicKey()), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
  .addOperation(Operation.payment({ destination: s.withdraw_anchor_account, asset: USDC, amount: s.amount_in }))
  .addMemo(Memo.hash(Buffer.from(s.withdraw_memo, "base64").toString("hex")))
  .setTimeout(60).build();
pay.sign(wallet);
console.log("paid:", (await horizon.submitTransaction(pay)).hash);
for (let k = 0; k < 20 && s.status === "pending_user_transfer_start"; k++) { await sleep(3000); s = await status(); }
console.log("status:", s.status, "|", s.message);
const offerId = Number(String(s.more_info_url).split("/r/o")[1]);

// a local buyer pays the user's account
const buyer = await account(null);
const bt = await signIn(buyer);
const res = await (await fetch(`${base}/api/reserve`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: bt, offerId, amount: "5" }) })).json();
if (res.error) throw new Error(res.error);
console.log(`buyer reserved order ${res.intentId}: pay ${res.fiatDue} ${res.currency} to ${res.payee}`);
const pr = await (await fetch(`${base}/api/prove-demo`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ intentId: res.intentId }) })).json();
console.log("proof settled:", pr.ok, pr.hash ?? pr.error);
const final = await status();
console.log("wallet sees:", final.status, final.amount_out, final.amount_out_asset, "|", final.message);
if (final.status !== "completed" || res.payee !== payee) process.exitCode = 1;

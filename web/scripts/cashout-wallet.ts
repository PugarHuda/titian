// Plays a wallet cashing USDC out to a PIX QR code through the anchor: SEP-10 -> quote (Gaian
// decodes and prices the QR) -> USDC to the anchor's Fystack MPC treasury with the memo ->
// settle: Fystack credits the deposit, the anchor pays the QR through Gaian, and the treasury
// refills the anchor under Fystack's policy. Public HTTP only.
// usage: node scripts/cashout-wallet.ts <site>
import { Asset, BASE_FEE, Horizon, Keypair, Memo, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

const base = process.argv[2] ?? "http://localhost:3100";
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const toml = await (await fetch(`${base}/.well-known/stellar.toml`)).text();
const AUTH = toml.match(/WEB_AUTH_ENDPOINT = "([^"]+)"/)![1];

const kp = Keypair.random();
await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
const setup = new TransactionBuilder(await horizon.loadAccount(kp.publicKey()), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
  .addOperation(Operation.changeTrust({ asset: USDC }))
  .addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: "500", destination: kp.publicKey(), destAsset: USDC, destAmount: "10" }))
  .setTimeout(60).build();
setup.sign(kp);
await horizon.submitTransaction(setup);
const ch = await (await fetch(`${AUTH}?account=${kp.publicKey()}`)).json();
const c = TransactionBuilder.fromXDR(ch.transaction, Networks.TESTNET);
c.sign(kp);
const jwt = (await (await fetch(AUTH, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transaction: c.toXDR() }) })).json()).token;

const post = async (body: unknown) => {
  const r = await (await fetch(`${base}/api/cashout`, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${jwt}` }, body: JSON.stringify(body) })).json();
  if (r.error) throw new Error(r.error);
  return r;
};
const q = await post({ action: "quote", country: "BR" });
console.log("quote:", q.usdc, "USDC for", q.fiat, q.fiatCurrency, "| beneficiary:", JSON.stringify(q.beneficiary).slice(0, 160));
const pay = new TransactionBuilder(await horizon.loadAccount(kp.publicKey()), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET })
  .addOperation(Operation.payment({ destination: q.to, asset: USDC, amount: q.usdc }))
  .addMemo(Memo.text(q.memo))
  .setTimeout(60).build();
pay.sign(kp);
const sent = await horizon.submitTransaction(pay);
console.log("into the treasury:", q.to, sent.hash);
const s = await post({ action: "settle", memo: q.memo, hash: sent.hash });
console.log("fystack deposit:", s.deposit.status, "| gaian:", s.gaian.statusLabel, s.payment, "| refill:", JSON.stringify(s.refill));
if (s.gaian.statusLabel !== "completed") process.exit(1);

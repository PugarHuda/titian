// A seller's Fystack MPC vault, from a wallet's side: SEP-10, open the vault (MPC wallet +
// MPC-signed USDC trustline), pay 2 USDC in, ask for 1 back (to the same account, after approval).
// usage: node scripts/vault-wallet.ts <site>
import { Asset, BASE_FEE, Horizon, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

const base = process.argv[2] ?? "http://localhost:3100";
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const kp = Keypair.random();
await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
const send = async (ops: ReturnType<typeof Operation.payment>[]) => {
  const t = new TransactionBuilder(await horizon.loadAccount(kp.publicKey()), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).setTimeout(60);
  ops.forEach((o) => t.addOperation(o));
  const tx = t.build(); tx.sign(kp);
  return horizon.submitTransaction(tx);
};
await send([Operation.changeTrust({ asset: USDC }), Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: "200", destination: kp.publicKey(), destAsset: USDC, destAmount: "5" })]);
const ch = await (await fetch(`${base}/auth?account=${kp.publicKey()}`)).json();
const c = TransactionBuilder.fromXDR(ch.transaction, Networks.TESTNET); c.sign(kp);
const jwt = (await (await fetch(`${base}/auth`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transaction: c.toXDR() }) })).json()).token;
const api = async (body?: unknown) => {
  const j = await (await fetch(`${base}/api/vault`, { method: body ? "POST" : "GET", headers: { authorization: `Bearer ${jwt}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined })).json();
  if (j.error) throw new Error(j.error);
  return j;
};
const v = (await api({ action: "open" })).vault;
console.log("vault:", v.address, v.balance);
console.log("in:", (await send([Operation.payment({ destination: v.address, asset: USDC, amount: "2" })])).hash);
console.log("balance:", (await api()).vault.balance);
console.log("out:", JSON.stringify((await api({ action: "withdraw", amount: "1" })).withdrawal));

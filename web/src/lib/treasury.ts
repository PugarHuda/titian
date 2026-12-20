// Cash out to any QR, through the anchor's Fystack treasury and Gaian.
//
//   1. quote:  Gaian decodes the QR and prices it; the user is told to send that much USDC to the
//              treasury, a Fystack MPC wallet on Stellar, with a one-time memo.
//   2. settle: the payment must be on the ledger (Horizon) and credited by Fystack (its deposit
//              record, or the deposit.confirmed webhook). The anchor's hot account then pays the
//              QR through Gaian, and asks Fystack to refill itself from the treasury by the same
//              amount. Fystack's policy decides that refill: small ones to the hot account pass
//              on their own, anything else waits for the approval group, and the anchor's key can
//              never send treasury money anywhere but the hot account.
//
// The user's USDC therefore sits in MPC custody, not in a hot key, from the moment it arrives;
// the hot key only ever holds one float, which the treasury tops up under a written policy.
import { Horizon, TransactionBuilder } from "@stellar/stellar-sdk";
import { createHash, randomBytes } from "node:crypto";
import { anchorKeypair } from "./anchor.ts";
import { HORIZON_URL, PASSPHRASE, USDC_ISSUER } from "./config.ts";
import { fy, fystackReady, withdraw } from "./fystack.ts";
import { call, gaianReady, orderQr, parseQr, settleQr, userFor, waitApproved } from "./gaian.ts";
import { kv } from "./http.ts";

export const USDC_ASSET = "e1f2a3b4-c5d6-4e7f-8a9b-0c1d2e3f4a5b"; // Fystack's id for Circle testnet USDC
export const treasuryWallet = () => process.env.FYSTACK_TREASURY ?? "";
export const treasuryReady = () => fystackReady() && gaianReady() && Boolean(treasuryWallet());

let addr = "";
export async function treasuryAddress(): Promise<string> {
  if (!addr) addr = (await fy<{ address: string }>("GET", `/wallets/${treasuryWallet()}/deposit-address?asset_id=${USDC_ASSET}`)).address;
  return addr;
}

type Pending = { account: string; qr: string; amount: number; country: string; usdc: string; memo: string; to: string };
const key = (memo: string) => `titian:cashout:${memo}`;

/** Prices `qr` and reserves a memo. `usdc` carries 1% over Gaian's quote for the minutes until
 *  the payout (the quote lives 120 s); any change stays in the treasury as the anchor's fee. */
export async function quoteCashout(account: string, qr: string, amount: number, country: string) {
  const anchor = anchorKeypair().publicKey();
  const userId = await userFor(anchor, country);
  await waitApproved(userId, country);
  const [beneficiary, q] = await Promise.all([
    parseQr(qr, country, userId).catch((e: Error) => ({ error: e.message })),
    gaianQuote(qr, amount, country, userId, anchor),
  ]);
  const usdc = (Math.ceil(Number(q.cryptoAmount) * 1.01 * 1e7) / 1e7).toFixed(7);
  const memo = `tq-${randomBytes(6).toString("hex")}`;
  const p: Pending = { account, qr, amount, country, usdc, memo, to: await treasuryAddress() };
  await kv([["SET", key(memo), JSON.stringify(p), "EX", "3600"]]);
  return { ...p, qr: undefined, beneficiary, fiat: q.fiatAmount, fiatCurrency: q.fiatCurrency, rate: q.exchangeRate, feeUsd: q.protocolFeeUsd };
}

async function gaianQuote(qr: string, amount: number, country: string, userId: string, from: string) {
  const q = await call<Record<string, string | number>>("POST", "/api/v2/quote", { qrString: qr, amount, country, chainId: 148, settlementCurrency: "USDC", userId, fromAddress: from });
  const cryptoAmount = q.cryptoAmount ?? q.settlementAmount ?? q.amountCrypto ?? q.totalCryptoAmount;
  if (!(Number(cryptoAmount) > 0)) throw new Error(`Gaian quote has no USDC amount: ${Object.keys(q).join(",")}`);
  return { cryptoAmount: String(cryptoAmount), fiatAmount: q.fiatAmount, fiatCurrency: q.fiatCurrency, exchangeRate: q.exchangeRate, protocolFeeUsd: q.protocolFeeUsd };
}

/** The user's payment, checked on the ledger: from them, to the treasury, in USDC, with the memo. */
async function paidIn(p: Pending, hash: string) {
  const h = new Horizon.Server(HORIZON_URL);
  const tx = await h.transactions().transaction(hash).call();
  if (!tx.successful || tx.memo !== p.memo) throw new Error("that transaction does not carry this cash-out's memo");
  const ops = await h.operations().forTransaction(hash).call();
  const pay = ops.records.find((o) => o.type === "payment" && o.from === p.account && o.to === p.to && o.asset_code === "USDC" && o.asset_issuer === USDC_ISSUER) as Horizon.ServerApi.PaymentOperationRecord | undefined;
  if (!pay || Number(pay.amount) < Number(p.usdc)) throw new Error(`send at least ${p.usdc} USDC from your account to ${p.to}`);
  return pay.amount;
}

/** Fystack's own record of the deposit (its indexer, or the deposit.confirmed webhook). The
 *  ledger has already shown the USDC in the MPC wallet, so a slow indexer only delays the record,
 *  not the payout: the answer says which it was. */
async function credited(hash: string): Promise<{ id?: string; status: string }> {
  for (let n = 0; n < 8; n++) {
    const list = await fy<{ id: string; tx_hash: string; status: string; amount: string; wallet_id: string }[]>(
      "GET", `/workspaces/${process.env.FYSTACK_WORKSPACE}/transactions?direction=in&search=${hash}&limit=5`);
    const t = list.find((x) => x.tx_hash === hash && x.wallet_id === treasuryWallet());
    if (t && ["confirmed", "completed"].includes(t.status)) return t;
    const hook = (await kv([["GET", `titian:fystack:deposit:${hash}`]]))?.[0];
    if (typeof hook === "string") return JSON.parse(hook) as typeof t & object;
    await new Promise((r) => setTimeout(r, 2000));
  }
  return { status: "on the ledger; Fystack's indexer has not recorded it yet" };
}

const uuidOf = (s: string) => { const h = createHash("sha256").update(s).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };

export async function settleCashout(memo: string, hash: string) {
  const done = (await kv([["GET", `${key(memo)}:done`]]))?.[0];
  if (typeof done === "string") return JSON.parse(done);
  const raw = (await kv([["GET", key(memo)]]))?.[0];
  if (typeof raw !== "string") throw new Error("unknown or expired cash-out: quote again");
  const p = JSON.parse(raw) as Pending;
  const lock = await kv([["SET", `${key(memo)}:lock`, "1", "NX", "EX", "300"]]);
  if (lock && lock[0] !== "OK") throw new Error("this cash-out is already being settled");
  try {
    return await payOut(p, memo, hash);
  } finally {
    await kv([["DEL", `${key(memo)}:lock`]]);
  }
}

async function payOut(p: Pending, memo: string, hash: string) {
  const received = await paidIn(p, hash);
  const deposit = await credited(hash);

  // The hot account pays Gaian: the order's own XDR, memo included, signed by the anchor.
  const kp = anchorKeypair();
  const o = await orderQr(kp.publicKey(), p.qr, p.amount, p.country);
  const tx = TransactionBuilder.fromXDR(o.xdr, PASSPHRASE);
  tx.sign(kp);
  const sent = await new Horizon.Server(HORIZON_URL).submitTransaction(tx);
  const gaian = await settleQr(o.orderId, sent.hash);

  // Then the treasury refills the hot account by what it paid, under Fystack's policy.
  let refill: { id?: string; status: string; auto_approved?: boolean; error?: string };
  try {
    const w = await withdraw(treasuryWallet(), USDC_ASSET, o.usdc, kp.publicKey(), `Titian refill for cash-out ${memo} (Gaian order ${o.orderId})`, uuidOf(memo));
    refill = { id: w.withdrawal.id, status: w.withdrawal.status, auto_approved: w.auto_approved };
  } catch (e) {
    refill = { status: "denied", error: (e as Error).message };
  }
  const out = { memo, received, deposit: { id: deposit.id, status: deposit.status }, payment: sent.hash, orderId: o.orderId, usdc: o.usdc, fiat: o.fiat, fiatCurrency: o.fiatCurrency, gaian, refill };
  await kv([["SET", `${key(memo)}:done`, JSON.stringify(out), "EX", String(30 * 86400)]]);
  return out;
}

/** The treasury as anyone can see it: balance, policy, last deposits and refills. */
export async function treasuryStatus() {
  const ws = process.env.FYSTACK_WORKSPACE;
  const [assets, txs, policies] = await Promise.all([
    fy<Array<{ asset?: { symbol?: string }; balance?: string; on_hold?: string; available_balance?: string }>>("GET", `/wallets/${treasuryWallet()}/overview?offset=0&limit=20`).catch(() => []),
    fy<Array<{ id: string; direction: string; amount: string; status: string; tx_hash: string; created_at: string; wallet_id: string; asset?: { symbol?: string } }>>("GET", `/workspaces/${ws}/transactions?limit=20`).catch(() => []),
    fy<Array<{ name: string; status: string; description?: string; approval_group?: { name: string; threshold: number } }>>("GET", `/workspaces/${ws}/policies?limit=10`).catch(() => []),
  ]);
  return {
    wallet: treasuryWallet(),
    address: await treasuryAddress(),
    custody: "Fystack MPC (threshold signatures; the key is never assembled)",
    balances: assets.map((a) => ({ asset: a.asset?.symbol, balance: a.balance, onHold: a.on_hold, available: a.available_balance })),
    policies: policies.map((x) => ({ name: x.name, status: x.status, rules: [x.description ?? "", x.approval_group ? `Approvals: ${x.approval_group.name}, ${x.approval_group.threshold} of its members` : ""].filter(Boolean) })),
    recent: txs.filter((t) => t.wallet_id === treasuryWallet()).slice(0, 10).map((t) => ({ direction: t.direction, amount: t.amount, asset: t.asset?.symbol, status: t.status, hash: t.tx_hash, at: t.created_at })),
  };
}

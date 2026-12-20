// SEP-31 receiving anchor, with no database. A sending anchor pays Titian USDC; Titian lists it
// as a cash-out offer whose payee is the receiver's bank account, and the first local buyer
// pays the receiver and proves it to the escrow. The same P2P leg a remittance uses.
//
// State lives on Stellar: the transaction id is an HMAC-tagged token carrying the amount,
// corridor and sealed receiver; the incoming payment is found by its memo (sha256 of the id);
// and once the offer exists, a data entry on the anchor account maps the id to the offer.
import { createHash, createHmac, createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { Asset, BASE_FEE, Horizon, Memo, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { anchorKeypair } from "./anchor";
import { kv } from "./http";
import { HORIZON_URL, PASSPHRASE, USDC_ISSUER } from "./config";
import { keyClient, readClient, submitFresh } from "./ramp";
import { openBox, sealPayee } from "./seal";
import { secretFor } from "./secrets";

/** Payout corridors: any currency the Reflector forex feed prices. */
export const CORRIDORS: Record<string, string> = {
  BRL: "Pix key, as pix:name@bank", MXN: "CLABE", ARS: "CBU or alias", EUR: "IBAN", GBP: "sort code and account number",
  CHF: "IBAN", CAD: "Interac e-mail", THB: "PromptPay id",
};
export const receiverType = (cur: string) => `sep31-receiver-${cur.toLowerCase()}`;

const b64u = (b: Buffer) => b.toString("base64url");

/** SEP-12 receiver id: the corridor and account, sealed so only this anchor can read them. */
export function receiverId(currency: string, account: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", secretFor("SEAL"), iv);
  const ct = Buffer.concat([c.update(JSON.stringify({ currency, account }), "utf8"), c.final()]);
  return "r_" + b64u(Buffer.concat([iv, c.getAuthTag(), ct]));
}

export function openReceiver(id: string): { currency: string; account: string } | null {
  try {
    const b = Buffer.from(id.slice(2), "base64url");
    const d = createDecipheriv("aes-256-gcm", secretFor("SEAL"), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8"));
  } catch {
    return null;
  }
}

type Payload = { amount: string; receiver: string; sender: string; at: number };

export function newTransactionId(p: Payload): string {
  const body = b64u(Buffer.from(JSON.stringify(p)));
  return `${body}.${b64u(createHmac("sha256", secretFor("MAC")).update(body).digest().subarray(0, 16))}`;
}

export function readTransactionId(id: string): Payload | null {
  const [body, tag] = id.split(".");
  if (!body || !tag || b64u(createHmac("sha256", secretFor("MAC")).update(body).digest().subarray(0, 16)) !== tag) return null;
  return JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
}

export const memoOf = (id: string) => createHash("sha256").update(id).digest();
const dataKey = (id: string) => `s31:${memoOf(id).toString("hex").slice(0, 40)}`;
const USDC = new Asset("USDC", USDC_ISSUER);

/** Has the sender's USDC arrived with this transaction's memo? */
async function paid(id: string, amount: string): Promise<boolean> {
  const h = new Horizon.Server(HORIZON_URL);
  const me = anchorKeypair().publicKey();
  const memo = memoOf(id).toString("base64");
  // the anchor's payments only (its many contract calls would push a payment out of a short window),
  // newest first, up to 1000 back: a sender who pays late is still found and listed or refunded
  let page = await h.payments().forAccount(me).order("desc").limit(200).join("transactions").call();
  for (let n = 0; n < 5 && page.records.length; n++, page = await page.next()) {
    for (const o of page.records as unknown as { type: string; to?: string; asset_code?: string; asset_issuer?: string; amount?: string; transaction_attr?: { memo_type?: string; memo?: string } }[]) {
      const t = o.transaction_attr;
      if (o.type === "payment" && t?.memo_type === "hash" && t.memo === memo && o.to === me && o.asset_code === "USDC" && o.asset_issuer === USDC_ISSUER && Number(o.amount) >= Number(amount)) return true;
    }
  }
  return false;
}

const inFlight = new Map<string, Promise<number | null>>();

/** The offer this transaction became, creating it once the payment has arrived. */
export function offerFor(id: string, p: Payload): Promise<number | null> {
  if (!inFlight.has(id)) inFlight.set(id, list(id, p).finally(() => inFlight.delete(id)));
  return inFlight.get(id)!;
}

// A claim (exclusive) must fail when the sequence moved: that is how only one of two racing
// servers gets past it. Plain bookkeeping writes are resequenced and retried instead.
async function setEntry(h: Horizon.Server, acct: Horizon.AccountResponse, name: string, value: string | null, exclusive = false) {
  const kp = anchorKeypair();
  const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.manageData({ name, value }))
    .setTimeout(60)
    .build();
  tx.sign(kp);
  await (exclusive ? h.submitTransaction(tx) : submitFresh(kp, tx));
}

async function list(id: string, p: Payload): Promise<number | null> {
  const h = new Horizon.Server(HORIZON_URL);
  const kp = anchorKeypair();
  const acct = await h.loadAccount(kp.publicKey());
  const entry = (acct.data_attr as Record<string, string>)[dataKey(id)];
  if (entry) {
    const v = Buffer.from(entry, "base64").toString("utf8");
    return v === "pending" ? recover(id, p) : Number(v);
  }
  if (!(await paid(id, p.amount))) return null;
  // Claim the payment before listing it. The claim is built on the sequence number just
  // loaded, so if two server instances race, only one transaction can land: the other fails
  // with a bad sequence and lists nothing. A failed listing leaves the claim at "pending",
  // which never lists twice by itself: recover() below finishes it.
  try {
    await setEntry(h, acct, dataKey(id), "pending", true);
  } catch {
    return null;
  }
  return createPayout(id, p);
}

/** A claim stuck at "pending": the listing failed or its result was never recorded. The payout
 * offer carries this transaction's key in its sealed box, so look for it first; list it only if
 * it is not there, under a short Redis lock so two servers cannot both list it. */
async function recover(id: string, p: Payload): Promise<number | null> {
  const kp = anchorKeypair();
  const c = await readClient();
  const n = Number((await c.offer_count()).result);
  for (let i = n - 1; i >= Math.max(0, n - 200); i--) {
    const o = (await c.offer({ offer_id: BigInt(i) })).result as { seller: string; payee_box: Buffer };
    if (o.seller === kp.publicKey() && openBox(o.payee_box)?.ref === dataKey(id)) {
      const h = new Horizon.Server(HORIZON_URL);
      await setEntry(h, await h.loadAccount(kp.publicKey()), dataKey(id), String(i)).catch(() => {});
      return i;
    }
  }
  const lock = await kv([["SET", `titian:s31lock:${dataKey(id)}`, "1", "NX", "EX", "300"]]);
  if (lock?.[0] !== "OK") return null; // no Redis, or another server is on it
  return createPayout(id, p).catch(() => null);
}

async function createPayout(id: string, p: Payload): Promise<number> {
  const kp = anchorKeypair();
  const h = new Horizon.Server(HORIZON_URL);
  const r = openReceiver(p.receiver)!;
  const { hash, box } = sealPayee(r.account, dataKey(id));
  const c = await keyClient(kp.secret());
  const amount = BigInt(Math.round(Number(p.amount) * 1e7));
  const sent = await (
    await c.create_offer({
      seller: kp.publicKey(), amount, currency: r.currency, price_e7: 0n,
      provider: payoutRail(r.currency),
      payee_hash: hash, payee_box: box,
      // at the oracle rate, screened buyers only, like the remittance leg; one buyer pays the
      // whole amount, so the receiver gets a single transfer and the payout cannot stall half done
      terms: { min_order: amount, max_order: amount, gate: kp.publicKey(), premium_bps: 0 },
    })
  ).signAndSend();
  const offerId = Number(sent.result);
  // The offer exists now; recording it is bookkeeping. The anchor key is shared (cash-outs, refills),
  // so the sequence can move under us: reload and retry, and if it still fails, recover() finds
  // the offer by its sealed box on the next poll. Either way this poll answers with the offer.
  for (let i = 0; i < 3; i++) {
    try { await setEntry(h, await h.loadAccount(kp.publicKey()), dataKey(id), String(offerId)); break; }
    catch { await new Promise((r) => setTimeout(r, 1500)); }
  }
  return offerId;
}

/** A payout nobody bought goes back to the sending anchor after this long. */
const REFUND_AFTER = 2 * 86_400;

/**
 * Returns an unbought payout to the sending anchor, once. The refund is claimed first with a
 * data entry written on the sequence number just loaded (as in list()), so of two racing
 * calls only one gets past the claim; close_offer alone would not do, since closing a closed
 * offer succeeds. ponytail: if the payment fails after the close, the claim stays and the
 * USDC sits with the anchor, reconciled by hand.
 */
async function refund(id: string, p: Payload, offerId: number) {
  const kp = anchorKeypair();
  const h = new Horizon.Server(HORIZON_URL);
  const claim = `s31r:${memoOf(id).toString("hex").slice(0, 40)}`;
  const acct = await h.loadAccount(kp.publicKey());
  if ((acct.data_attr as Record<string, string>)[claim]) return;
  try {
    await setEntry(h, acct, claim, "1", true);
  } catch {
    return; // another instance claimed it, or the sequence moved: try again on the next poll
  }
  const c = await keyClient(kp.secret());
  try {
    await (await c.close_offer({ offer_id: BigInt(offerId) })).signAndSend();
  } catch {
    // an order arrived since we looked: nothing to refund now, so give the claim back
    await setEntry(h, await h.loadAccount(kp.publicKey()), claim, null);
    return;
  }
  const o = (await (await readClient()).offer({ offer_id: BigInt(offerId) })).result;
  const back = (Number(p.amount) - Number(o.sold) / 1e7).toFixed(7);
  const tx = new TransactionBuilder(await h.loadAccount(kp.publicKey()), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(Operation.payment({ destination: p.sender, asset: USDC, amount: back }))
    .addMemo(Memo.hash(memoOf(id).toString("hex")))
    .setTimeout(60)
    .build();
  tx.sign(kp);
  await submitFresh(kp, tx);
}

/**
 * The proof rail a corridor's payouts are listed on. On testnet every corridor uses the
 * self-attested demo rail, so a SEP-31 payout there is as simulated as any demo purchase.
 * Set SEP31_RAIL_<CUR> to a real Reclaim rail (registered with set_provider) to change that.
 */
const payoutRail = (cur: string) => process.env[`SEP31_RAIL_${cur}`] ?? "demo";

/** SEP-31 transaction object, read from the chain. */
export async function sep31Transaction(id: string, p: Payload, origin: string) {
  const r = openReceiver(p.receiver);
  const offerId = await offerFor(id, p);
  const base = {
    id,
    amount_in: p.amount,
    amount_in_asset: `stellar:USDC:${USDC_ISSUER}`,
    amount_fee: "0",
    stellar_account_id: anchorKeypair().publicKey(),
    stellar_memo_type: "hash",
    stellar_memo: memoOf(id).toString("base64"),
    started_at: new Date(p.at * 1000).toISOString(),
  };
  if (offerId === null) return { ...base, status: "pending_sender", message: "Waiting for the USDC payment with this memo." };
  const c = await readClient();
  let o = (await c.offer({ offer_id: BigInt(offerId) })).result;
  if (!o.closed && o.locked === 0n && o.available > 0n && Date.now() / 1000 > p.at + REFUND_AFTER) {
    await refund(id, p, offerId);
    o = (await c.offer({ offer_id: BigInt(offerId) })).result;
  }
  const refunded = o.closed ? Number(p.amount) - Number(o.sold) / 1e7 : 0;
  const priceE7 = BigInt((await c.offer_price({ offer_id: BigInt(offerId) })).result);
  // the contract's fiat_due: ceil(amount * price) in cents, rounding in the seller's favour
  const cents = (BigInt(Math.round(Number(p.amount) * 1e7)) * priceE7 * 100n + 10n ** 14n - 1n) / 10n ** 14n;
  const status = o.closed && refunded > 0 ? "refunded" : o.sold > 0n && o.available === 0n && o.locked === 0n ? "completed" : "pending_receiver";
  return {
    ...base,
    status,
    amount_out: (Number(cents) / 100).toFixed(2),
    amount_out_asset: `iso4217:${r?.currency}`,
    more_info_url: `${origin}/r/o${offerId}`,
    ...(refunded > 0 && { refunds: { amount_refunded: refunded.toFixed(7), amount_fee: "0", payments: [{ id_type: "stellar", amount: refunded.toFixed(7), fee: "0" }] } }),
    message: status === "refunded"
      ? `No local buyer paid the receiver within 2 days: ${refunded.toFixed(2)} USDC went back to the sender with this transaction's memo.`
      : status === "completed"
      ? `Paid out: a local buyer paid the receiver and proved it on-chain (offer #${offerId}).`
      : o.sold > 0n
      ? `${(Number(o.sold) / 1e7).toFixed(2)} of ${p.amount} USDC paid out to the receiver so far (offer #${offerId}).`
      : o.locked > 0n
      ? `A local buyer reserved offer #${offerId} and is paying the receiver now.`
      : `Listed as cash-out offer #${offerId}; the first ${r?.currency} buyer pays the receiver directly.`,
  };
}

/**
 * A withdrawal paid the classic way (SEP-24 classic wallets, SEP-6): USDC to the anchor with a
 * hash memo, then the SEP-31 payout path lists it to the user's account and refunds it after two
 * days unpaid. Bound once per withdrawal id (NX), so the payee cannot be swapped later.
 */
export async function bindClassicWithdrawal(txid: string, account: string, currency: string, payee: string, amount: number) {
  if (!CORRIDORS[currency]) return { error: `no payout corridor for ${currency}`, code: 400 };
  const p = payee.trim();
  if (!p || p.length > 200 || p.includes("\n")) return { error: "enter the account buyers pay, up to 200 characters on one line", code: 400 };
  if (!(amount >= 1 && amount <= 1000)) return { error: "amount must be between 1 and 1000 USDC", code: 400 };
  const id31 = newTransactionId({ amount: String(amount), receiver: receiverId(currency, p), sender: account, at: Math.floor(Date.now() / 1000) });
  const set = await kv([["SET", `titian:w24c:${txid}`, id31, "NX", "EX", String(30 * 86400)]]);
  if (!set) return { error: "classic withdrawals need the anchor's store, which is not reachable", code: 503 };
  if (set[0] !== "OK") return { error: "this withdrawal already has payment instructions", code: 409 };
  return { account: anchorKeypair().publicKey(), memo: memoOf(id31).toString("base64"), memo_type: "hash", amount: String(amount) };
}

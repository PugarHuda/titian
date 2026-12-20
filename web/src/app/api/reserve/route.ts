// Opens an intent for a buyer who proved control of their account with SEP-10: either the
// SEP-24 interactive token (carries the deposit id) or a plain SEP-10 token from the web app.
// The buyer never pays fees; the anchor key relays.
import { txRef, verifyJwt } from "@/lib/anchor";
import { ipOf, fail, json, limited, toStroops } from "@/lib/http";
import { reportsOf } from "@/lib/med";
import { type OnwardArg, cancel, contractError, hasUsdcTrustline, intentView, openIntent, reserve } from "@/lib/relay";
import { readClient } from "@/lib/ramp";
import { sealPayee } from "@/lib/seal";

export async function POST(req: Request) {
  const b = await req.json();
  const t = verifyJwt<{ txid?: string }>(b.token);
  if (!t) return fail("sign in with your wallet first (your session may have expired)", 403);
  const recipient = t.sub;
  const ref = t.txid ? txRef(t.txid) : undefined;
  // the gate: offers on this anchor need its co-signature, so these limits bind on-chain too
  if ((await limited(`ip:${ipOf(req)}`, 12, 600)) || (await limited(`acct:${recipient}`, 6, 600))) {
    return fail("too many orders in a short time: wait a few minutes", 429);
  }
  // remittance: the USDC becomes a cash-out offer paying someone's bank, in the sender's name
  let onward: OnwardArg | undefined;
  if (b.onward) {
    const payee = String(b.onward.payee ?? "").trim();
    const currency = String(b.onward.currency ?? "");
    if (!/^[A-Z]{3}$/.test(currency) || payee.length < 3 || payee.length > 120) return fail("enter the currency and the bank or Pix account to pay out to");
    const { hash, box } = sealPayee(payee);
    onward = { currency, provider: "demo", payee_hash: hash, payee_box: box };
  }

  const amount = toStroops(b.amount);
  if (!amount || amount < 10_000_000n) return fail("the smallest order is 1 USDC");
  const c = await readClient();
  const limit = BigInt((await c.buyer_limit({ recipient })).result);
  if (amount > limit) return fail(`this account can buy up to ${Number(limit) / 1e7} USDC right now: each completed purchase raises the limit`);
  // Reserving is free, so fresh accounts could lock sellers' USDC for an hour at a time. An
  // account with no completed purchase yet (limit still the base) gets fewer tries; the contract
  // adds strikes for orders left to expire (three in a day: a day off).
  // ponytail: a refundable buyer deposit closes this for good; it needs a contract change (README roadmap)
  const base = BigInt((await c.config()).result.base_limit);
  const fresh = limit <= base;
  // The contract raises a buyer's limit with every settled order, on any rail, and a demo-rail
  // proof costs nothing. So on a real rail (PayPal can be clawed back) the anchor, which co-signs
  // every order here, holds the buyer to the base limit: free demo fills buy no credit there.
  // ponytail: per-rail fill counts in the contract would lift this; a contract change (v1.5)
  const offer = await c.offer({ offer_id: BigInt(Number(b.offerId) || 0) }).then((r) => r.result).catch(() => null);
  if (offer && String(offer.provider) !== "demo" && amount > base) {
    return fail(`on the ${String(offer.provider)} rail an account can buy up to ${Number(base) / 1e7} USDC an order until real-rail history counts on its own`);
  }
  if (fresh && ((await limited(`new-acct:${recipient}`, 2, 3600)) || (await limited(`new-ip:${ipOf(req)}`, 8, 3600)))) {
    return fail("new accounts can open two orders an hour: finish or cancel the one you have, or wait a little", 429);
  }
  // a seller reported a reversed transfer from this account (Pix MED style, lib/med.ts)
  const med = await reportsOf(recipient);
  if (med.length) return fail(`a seller reported a reversed bank transfer from this account (order #${med[0].intentId}); it cannot reserve through this anchor until ${new Date((med[0].at + 30 * 86400) * 1000).toISOString().slice(0, 10)}`, 403);
  // a remittance never lands in the wallet, so it needs no trustline
  const tl = onward ? true : await hasUsdcTrustline(recipient);
  if (tl === "no-account") return fail("that Stellar account does not exist yet: use \"Test wallet\" or fund it first");
  if (!tl) return fail("that account has no USDC trustline yet: add USDC in your wallet first (Titian can pay the reserve for you)");

  // One open order per account. Expired ones are cleared; a live one is only resumed for the
  // same deposit session (or the same signed-in web buyer), never handed to anyone else.
  const open = await openIntent(recipient);
  if (open !== null) {
    const o = await intentView(open);
    if (o.expires <= Date.now() / 1000 && !o.disputed) {
      await cancel(open);
    } else if ((ref ? ref.toString("hex") : null) === o.sep24Ref) {
      return json({ ...o, resumed: true });
    } else {
      const until = new Date(o.expires * 1000).toISOString().slice(11, 16);
      return fail(`this account already has an open order (#${open}) until ${until} UTC: finish it there or wait for it to expire`, 409);
    }
  }
  try {
    const { intentId, hash } = await reserve(recipient, Number(b.offerId), amount, ref, onward);
    return json({ ...(await intentView(intentId)), hash });
  } catch (e) {
    return fail(contractError(e));
  }
}

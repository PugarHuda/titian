// Opens an intent for a buyer who proved control of their account with SEP-10: either the
// SEP-24 interactive token (carries the deposit id) or a plain SEP-10 token from the web app.
// The buyer never pays fees; the anchor key relays.
import { txRef, verifyJwt } from "@/lib/anchor";
import { fail, json, toStroops } from "@/lib/http";
import { cancel, contractError, hasUsdcTrustline, intentView, openIntent, reserve } from "@/lib/relay";
import { readClient } from "@/lib/ramp";

export async function POST(req: Request) {
  const b = await req.json();
  const t = verifyJwt<{ txid?: string }>(b.token);
  if (!t) return fail("sign in with your wallet first (your session may have expired)", 403);
  const recipient = t.sub;
  const ref = t.txid ? txRef(t.txid) : undefined;

  const amount = toStroops(b.amount);
  if (!amount || amount < 10_000_000n) return fail("the smallest order is 1 USDC");
  const limit = BigInt((await (await readClient()).buyer_limit({ recipient })).result);
  if (amount > limit) return fail(`this account can buy up to ${Number(limit) / 1e7} USDC right now: each completed purchase raises the limit`);
  const tl = await hasUsdcTrustline(recipient);
  if (tl === "no-account") return fail("that Stellar account does not exist yet: fund it first (testnet: friendbot)");
  if (!tl) return fail("that account has no USDC trustline yet: add USDC in your wallet first");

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
    const { intentId, hash } = await reserve(recipient, Number(b.offerId), amount, ref);
    return json({ ...(await intentView(intentId)), hash });
  } catch (e) {
    return fail(contractError(e));
  }
}

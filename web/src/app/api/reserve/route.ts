// Opens an intent for a buyer. Either a SEP-24 deposit (token from the interactive flow)
// or a direct web purchase (plain account). The buyer never needs to sign anything.
import { txRef, verifyJwt } from "@/lib/anchor";
import { fail, isAccount, json, toStroops } from "@/lib/http";
import { contractError, hasUsdcTrustline, intentView, openIntent, reserve } from "@/lib/relay";

export async function POST(req: Request) {
  const b = await req.json();
  let recipient: string, ref: Buffer | undefined;
  if (b.token) {
    const t = verifyJwt<{ txid: string }>(b.token);
    if (!t?.txid) return fail("session expired, start the deposit again from your wallet", 403);
    recipient = t.sub;
    ref = txRef(t.txid);
  } else if (isAccount(b.account)) {
    recipient = b.account;
  } else return fail("enter a valid Stellar address (G...)");

  const amount = toStroops(b.amount);
  if (!amount || amount < 10_000_000n || amount > 500n * 10_000_000n) return fail("amount must be between 1 and 500 USDC");
  const tl = await hasUsdcTrustline(recipient);
  if (tl === "no-account") return fail("that Stellar account does not exist yet: fund it first (testnet: friendbot)");
  if (!tl) return fail("that account has no USDC trustline yet: add USDC in your wallet first");
  // One open order per address: if there is one, continue it instead of opening another.
  // (So someone opening an order "for" you only ever creates an order you can complete.)
  const open = await openIntent(recipient);
  if (open !== null) return json({ ...(await intentView(open)), resumed: true });
  try {
    const { intentId, hash } = await reserve(recipient, Number(b.offerId), amount, ref);
    return json({ ...(await intentView(intentId)), hash });
  } catch (e) {
    return fail(contractError(e));
  }
}

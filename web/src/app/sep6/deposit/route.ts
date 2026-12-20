import { newTxId, signJwt, verifySession } from "@/lib/anchor";
import { fail, json, kv, originOf } from "@/lib/http";
import { bestOffer } from "@/lib/quotes";
import { METHODS, cors, methodOf } from "@/lib/sep6";
import { POST as reserve } from "@/app/api/reserve/route";

export async function GET(req: Request) {
  const auth = verifySession(req);
  if (!auth) return fail("authentication_required", 403);
  const q = new URL(req.url).searchParams;
  if (q.get("asset_code") !== "USDC") return fail("only USDC deposits are supported");
  if (q.get("account") && q.get("account") !== auth.sub) return fail("account does not match SEP-10 token");
  const currency = METHODS[methodOf(q)];
  if (!currency) return fail(`funding_method must be one of ${Object.keys(METHODS).join(", ")}`);
  const amount = Number(q.get("amount") ?? 10);
  if (!(amount >= 1 && amount <= 1000)) return fail("amount must be between 1 and 1000 USDC");
  const id = newTxId(auth.sub);
  const origin = originOf(req);
  const token = signJwt({ sub: auth.sub, txid: id }, 3600, origin);
  await kv([["LPUSH", `titian:s24:${auth.sub}`, id], ["LTRIM", `titian:s24:${auth.sub}`, "0", "49"]]);
  const page = (offerId?: number) => `${origin}/deposit?token=${token}${offerId === undefined ? "" : `&offer=${offerId}`}&amount=${amount}`;

  // reserve the cheapest fitting offer now, with the same checks and relay as the interactive page
  const offer = await bestOffer(currency, amount);
  const r = offer && await reserve(new Request(`${origin}/api/reserve`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-forwarded-for": req.headers.get("x-forwarded-for") ?? "" },
    body: JSON.stringify({ token, offerId: offer.id, amount: String(amount) }),
  }));
  const i = r ? await r.json() : { error: `no seller can fill ${amount} USDC in ${currency} right now` };
  if (i.error) {
    // nothing reserved (no seller, no USDC trustline yet, an order already open…): the
    // transaction exists as incomplete and the page finishes it once that is sorted out
    return json({ id, how: `Not reserved yet: ${i.error}. Open ${page()} to pick a seller.`, eta: 3600, min_amount: 1, max_amount: 1000, fee_percent: 0.25, extra_info: { message: i.error } });
  }
  return json({
    id,
    how: `Send exactly ${i.fiatDue} ${i.currency} to ${i.payee} within an hour, then prove the transfer at ${page(offer!.id)}`,
    instructions: {
      "organization.bank_account_number": { value: i.payee, description: `the seller's ${i.currency} account: send exactly ${i.fiatDue} ${i.currency}` },
    },
    eta: 3600,
    min_amount: 1,
    max_amount: 1000,
    fee_percent: 0.25,
    extra_info: { message: `Titian order #${i.intentId}: a peer seller's USDC is reserved for you. Prove the transfer at ${page(offer!.id)}` },
  });
}
export const OPTIONS = () => new Response(null, { headers: cors });

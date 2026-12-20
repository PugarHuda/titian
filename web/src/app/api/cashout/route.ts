// Cash out to any QR code through the anchor: Fystack holds the USDC, Gaian pays the QR.
//   POST { action: "quote", qr?, amount?, country? }  (Authorization: Bearer <SEP-10 token>)
//        -> { to, memo, usdc, beneficiary, fiat, fiatCurrency, rate }: send usdc to `to` with `memo`
//   POST { action: "settle", memo, hash }  -> deposit, Gaian payment and treasury refill
import { verifySession } from "@/lib/anchor";
import { SANDBOX_QR } from "@/lib/gaian";
import { fail, ipOf, json, limited } from "@/lib/http";
import { quoteCashout, settleCashout, treasuryReady } from "@/lib/treasury";

export const maxDuration = 120;

export async function POST(req: Request) {
  if (!treasuryReady()) return fail("the Fystack treasury or Gaian key is not configured on this deployment", 503);
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  try {
    if (b.action === "settle") {
      if (!/^tq-[0-9a-f]{12}$/.test(String(b.memo)) || !/^[0-9a-f]{64}$/.test(String(b.hash))) return fail("memo and a transaction hash are required");
      return json(await settleCashout(String(b.memo), String(b.hash)));
    }
    const s = verifySession(req);
    if (!s) return fail("sign in with SEP-10 first", 401);
    if (await limited(`cashout:${ipOf(req)}`, 6, 3600)) return fail("six cash-outs an hour from one address", 429);
    const country = b.country === "VN" ? "VN" : "BR";
    const qr = typeof b.qr === "string" && b.qr.length < 600 ? b.qr : country === "VN" ? SANDBOX_QR.VND : SANDBOX_QR.BRL;
    const amount = Number(b.amount ?? (country === "VN" ? 50000 : 25));
    if (!(amount > 0) || amount > (country === "VN" ? 2_500_000 : 500)) return fail("amount out of range");
    return json(await quoteCashout(s.sub, qr, amount, country));
  } catch (e) {
    return fail((e as Error).message, 502);
  }
}

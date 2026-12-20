// Reversed-transfer reports (Pix MED style), see lib/med.ts.
//   GET  ?buyer=G…                        -> that account's reports from the last 30 days (public)
//   POST { intentId, note } (SEP-10 session of the order's seller) -> files one
import { verifySession } from "@/lib/anchor";
import { fail, ipOf, json, limited } from "@/lib/http";
import { report, reportsOf } from "@/lib/med";

export async function GET(req: Request) {
  const buyer = new URL(req.url).searchParams.get("buyer") ?? "";
  if (!/^G[A-Z2-7]{55}$/.test(buyer)) return fail("pass buyer=G…");
  return json({ buyer, reports: await reportsOf(buyer) });
}

export async function POST(req: Request) {
  const s = verifySession(req);
  if (!s) return fail("sign in with SEP-10 first", 401);
  if (await limited(`med:${ipOf(req)}`, 5, 3600)) return fail("five reports an hour from one address", 429);
  const b = (await req.json().catch(() => ({}))) as { intentId?: unknown; note?: unknown };
  const id = Number(b.intentId);
  if (!Number.isInteger(id) || id < 0) return fail("intentId must be an order number");
  try {
    return json(await report(s.sub, id, typeof b.note === "string" ? b.note : ""));
  } catch (e) {
    return fail((e as Error).message, 400);
  }
}

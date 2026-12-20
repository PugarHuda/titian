import { verifyJwt, verifySession } from "@/lib/anchor";
import { fail, json } from "@/lib/http";

export async function GET(req: Request, ctx: RouteContext<"/sep38/quote/[id]">) {
  const auth = verifySession(req);
  if (!auth) return fail("authentication_required", 403);
  const { id } = await ctx.params;
  const q = verifyJwt<{ quote: Record<string, unknown> }>(id, "quote");
  if (!q || q.sub !== auth.sub) return fail("quote not found or expired", 404);
  return json({ id, ...q.quote, offerId: undefined });
}

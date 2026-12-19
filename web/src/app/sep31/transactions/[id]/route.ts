import { verifyJwt } from "@/lib/anchor";
import { fail, json, originOf } from "@/lib/http";
import { readTransactionId, sep31Transaction } from "@/lib/sep31";

export async function GET(req: Request, ctx: RouteContext<"/sep31/transactions/[id]">) {
  const t = verifyJwt(req.headers.get("authorization"));
  if (!t) return fail("SEP-10 token required", 403);
  const { id } = await ctx.params;
  const p = readTransactionId(id);
  if (!p || p.sender !== t.sub) return fail("no such transaction", 404);
  return json({ transaction: await sep31Transaction(id, p, originOf(req)) });
}

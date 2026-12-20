import { sep24Transaction, txIdValid, verifyJwt } from "@/lib/anchor";
import { fail, json, originOf } from "@/lib/http";

export async function GET(req: Request) {
  const auth = verifyJwt(req.headers.get("authorization"));
  if (!auth) return fail("authentication_required", 403);
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (!txIdValid(id, auth.sub)) return fail("transaction not found", 404);
  return json({ transaction: await sep24Transaction(id, originOf(req), auth.sub) });
}

export const OPTIONS = () => new Response(null, { headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET" } });

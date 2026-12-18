// ponytail: stateless anchor keeps no per-account index; wallets poll /transaction?id=.
import { verifyJwt } from "@/lib/anchor";
import { fail, json } from "@/lib/http";

export function GET(req: Request) {
  if (!verifyJwt(req.headers.get("authorization"))) return fail("authentication_required", 403);
  return json({ transactions: [] });
}

export const OPTIONS = () => new Response(null, { headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET" } });

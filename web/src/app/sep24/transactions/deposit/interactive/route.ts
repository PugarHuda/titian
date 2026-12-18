import { newTxId, signJwt, verifyJwt } from "@/lib/anchor";
import { body, fail, json, originOf } from "@/lib/http";

export async function POST(req: Request) {
  const auth = verifyJwt(req.headers.get("authorization"));
  if (!auth) return fail("authentication_required", 403);
  const b = await body(req);
  if (b.asset_code !== "USDC") return fail("only USDC deposits are supported");
  const account = auth.sub;
  if (b.account && b.account !== account) return fail("account does not match SEP-10 token", 403);
  const id = newTxId(account);
  const token = signJwt({ sub: account, txid: id }, 3600, originOf(req));
  const url = `${originOf(req)}/deposit?token=${token}${b.amount ? `&amount=${encodeURIComponent(b.amount)}` : ""}`;
  return json({ type: "interactive_customer_info_needed", url, id });
}

export const OPTIONS = () => new Response(null, { headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "POST" } });

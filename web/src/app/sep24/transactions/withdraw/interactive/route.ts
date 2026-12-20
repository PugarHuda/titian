// SEP-24 withdrawal: the interactive page turns the wallet's USDC into a cash-out offer that
// pays the account holder's bank. A local buyer pays that bank, proves it, and takes the USDC.
import { newTxId, signJwt, verifyJwt } from "@/lib/anchor";
import { body, fail, json, kv, originOf } from "@/lib/http";

export async function POST(req: Request) {
  const auth = verifyJwt(req.headers.get("authorization"));
  if (!auth) return fail("authentication_required", 403);
  const b = await body(req);
  if (b.asset_code !== "USDC") return fail("only USDC withdrawals are supported");
  const account = auth.sub;
  if (b.account && b.account !== account) return fail("account does not match SEP-10 token");
  const id = newTxId(account, "withdrawal");
  await kv([["LPUSH", `titian:s24:${account}`, id], ["LTRIM", `titian:s24:${account}`, "0", "49"]]);
  const token = signJwt({ sub: account, txid: id, kind: "withdrawal" }, 3600, originOf(req));
  const amount = b.amount ? `&amount=${encodeURIComponent(b.amount)}` : "";
  return json({ type: "interactive_customer_info_needed", url: `${originOf(req)}/withdraw?token=${token}${amount}`, id });
}

export const OPTIONS = () => new Response(null, { headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "POST" } });

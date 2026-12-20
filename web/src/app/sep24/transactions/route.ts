// Transaction history: ids come from the Redis list the deposit route keeps per account,
// each status straight from the contract. Without Redis the list is empty.
import { isWithdrawal, sep24Transaction, txIdValid, verifyJwt } from "@/lib/anchor";
import { fail, json, kv, originOf } from "@/lib/http";

export async function GET(req: Request) {
  const auth = verifyJwt(req.headers.get("authorization"));
  if (!auth) return fail("authentication_required", 403);
  const q = new URL(req.url).searchParams;
  if (q.get("asset_code") !== "USDC") return fail("asset_code must be USDC");
  const kind = q.get("kind");
  if (kind && kind !== "deposit" && kind !== "withdrawal") return fail("kind must be deposit or withdrawal");
  const limit = Math.min(Math.max(Number(q.get("limit")) || 50, 1), 50);
  const since = q.get("no_older_than") ? Date.parse(q.get("no_older_than")!) : 0;
  if (Number.isNaN(since)) return fail("no_older_than must be an ISO 8601 time");
  let ids = (((await kv([["LRANGE", `titian:s24:${auth.sub}`, "0", "49"]]))?.[0] as string[]) ?? []).filter(
    (id) => txIdValid(id, auth.sub) && (!kind || (kind === "withdrawal") === isWithdrawal(id)),
  );
  const paging = q.get("paging_id");
  if (paging) ids = ids.slice(ids.indexOf(paging) + 1);
  ids = ids.filter((id) => parseInt(id.split("-")[0], 36) >= since).slice(0, limit);
  return json({ transactions: await Promise.all(ids.map((id) => sep24Transaction(id, originOf(req), auth.sub))) });
}

export const OPTIONS = () => new Response(null, { headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET" } });

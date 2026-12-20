// SEP-6 status: the same records as SEP-24 (deposits from the contract, withdrawals from their
// offer), plus withdrawals to a QR code, which settle through the Fystack treasury and Gaian.
import { after } from "next/server";
import { txIdValid, verifySession } from "@/lib/anchor";
import { fail, json } from "@/lib/http";
import { qrMemoOf, qrWithdrawalStatus } from "@/lib/treasury";
import { GET as sep24, OPTIONS } from "@/app/sep24/transaction/route";

export const maxDuration = 120;

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const memo = id ? await qrMemoOf(id) : null;
  if (!memo) return sep24(req);
  const auth = verifySession(req);
  if (!auth) return fail("authentication_required", 403);
  if (!txIdValid(id, auth.sub)) return fail("transaction not found", 404);
  const t = await qrWithdrawalStatus(id, memo, (f) => after(f));
  return t ? json({ transaction: t }) : fail("transaction not found", 404);
}
export { OPTIONS };

// SEP-24 withdraw for wallets that only know the classic flow: send USDC to
// withdraw_anchor_account with a memo. That payment goes through the SEP-31 payout machinery:
// the anchor lists the USDC as a cash-out offer to the user's account, and refunds it to the
// wallet if no buyer pays within two days. Unlike the default withdraw, the anchor holds the
// USDC between the payment and the listing, so the page says so before the user picks it.
import { anchorKeypair, verifyJwt } from "@/lib/anchor";
import { fail, json, kv } from "@/lib/http";
import { CORRIDORS, memoOf, newTransactionId, receiverId } from "@/lib/sep31";

export async function POST(req: Request) {
  const { withdraw, currency, payee, amount } = await req.json();
  const t = verifyJwt<{ sub: string; txid?: string; kind?: string }>(withdraw);
  if (!t?.txid || t.kind !== "withdrawal") return fail("this withdrawal link has expired: start again from your wallet", 403);
  const cur = String(currency ?? "");
  if (!CORRIDORS[cur]) return fail(`no payout corridor for ${cur}`);
  const p = String(payee ?? "").trim();
  if (!p || p.length > 200 || p.includes("\n")) return fail("enter the account buyers pay, up to 200 characters on one line");
  const a = Number(amount);
  if (!(a >= 1 && a <= 1000)) return fail("amount must be between 1 and 1000 USDC");
  const id31 = newTransactionId({ amount: String(a), receiver: receiverId(cur, p), sender: t.sub, at: Math.floor(Date.now() / 1000) });
  // NX: a withdrawal is bound to one payment instruction, so a reload cannot swap the payee
  const set = await kv([["SET", `titian:w24c:${t.txid}`, id31, "NX", "EX", String(30 * 86400)]]);
  if (!set) return fail("withdrawals from classic wallets need the anchor's store, which is not reachable", 503);
  if (set[0] !== "OK") return fail("this withdrawal already has payment instructions: send the USDC your wallet shows", 409);
  return json({ account: anchorKeypair().publicKey(), memo: memoOf(id31).toString("base64"), memo_type: "hash", amount: String(a) });
}

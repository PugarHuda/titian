// SEP-12, minimal. Titian bounds risk with on-chain buyer limits (100 USDC, rising with
// proven purchases, max 1,000), so below those limits no customer fields are required.
// SEP-31 receivers are the exception: their payout account is what the customer record is
// for. It is not stored: the returned id is the account itself, sealed for this anchor.
import { verifyJwt } from "@/lib/anchor";
import { body, fail, json, kv } from "@/lib/http";
import { CORRIDORS, openReceiver, receiverId, receiverType } from "@/lib/sep31";

const auth = (req: Request) => verifyJwt(req.headers.get("authorization"));
const corridorOf = (type: string | null) => Object.keys(CORRIDORS).find((c) => receiverType(c) === type);

export async function GET(req: Request) {
  const t = auth(req);
  if (!t) return fail("SEP-10 token required", 403);
  const q = new URL(req.url).searchParams;
  const id = q.get("id");
  if (id?.startsWith("r_") && openReceiver(id)) return json({ id, status: "ACCEPTED", fields: {} });
  const cur = corridorOf(q.get("type"));
  if (cur) {
    return json({
      status: "NEEDS_INFO",
      fields: { bank_account_number: { type: "string", description: `The receiver's ${CORRIDORS[cur]}, exactly as their bank shows it` } },
    });
  }
  // a shared (custodial) account tells its customers apart by memo, as SEP-12 asks
  // ponytail: the one bit kept per customer, that a PUT happened (Redis, 30 days); without Redis, everyone is registered
  const own = id && (id === t.sub || id.startsWith(`${t.sub}:`)) ? id : null;
  const known = own ?? customerId(t.sub, q.get("memo"));
  const put = own ? 1 : ((await kv([["EXISTS", `titian:kyc:${known}`]]))?.[0] ?? 1);
  if (put) {
    const id = known;
    return json({ id, status: "ACCEPTED", fields: {}, message: "No KYC needed: purchases are capped on-chain per account" });
  }
  // not registered yet: one PUT, with no required fields, registers it (the id is derived, not stored)
  return json({
    status: "NEEDS_INFO",
    fields: {
      first_name: { type: "string", description: "First name (optional: no KYC below the on-chain limits)", optional: true },
      last_name: { type: "string", description: "Last name (optional)", optional: true },
    },
  });
}

export async function PUT(req: Request) {
  const t = auth(req);
  if (!t) return fail("SEP-10 token required", 403);
  const b = await body(req); // JSON or form, as SEP-12 allows
  const cur = corridorOf(b.type ?? null);
  if (cur) {
    const account = String(b.bank_account_number ?? "").trim();
    if (account.length < 3 || account.length > 120) return fail("bank_account_number is required for a receiver");
    return json({ id: receiverId(cur, account) }, 202);
  }
  const id = customerId(t.sub, b.memo);
  await kv([["SET", `titian:kyc:${id}`, "1", "EX", String(30 * 86400)]]);
  return json({ id }, 202);
}

const customerId = (account: string, memo?: string | null) => (memo ? `${account}:${String(memo).slice(0, 64)}` : account);

export async function DELETE(req: Request) {
  const t = auth(req);
  if (!t) return fail("SEP-12 needs a SEP-10 token", 403);
  const memo = new URL(req.url).searchParams.get("memo") ?? (await body(req).catch(() => ({}) as Record<string, string>)).memo;
  await kv([["DEL", `titian:kyc:${customerId(t.sub, memo)}`]]);
  return new Response(null, { status: 200 });
}

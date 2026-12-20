// SEP-12, minimal. Titian bounds risk with on-chain buyer limits (100 USDC, rising with
// proven purchases, max 1,000), so below those limits no customer fields are required.
// SEP-31 receivers are the exception: their payout account is what the customer record is
// for. It is not stored: the returned id is the account itself, sealed for this anchor.
import { verifyJwt } from "@/lib/anchor";
import { body, fail, json } from "@/lib/http";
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
  const self = id && (id === t.sub || id.startsWith(`${t.sub}:`)) ? id : customerId(t.sub, q.get("memo"));
  return json({ id: self, status: "ACCEPTED", fields: {}, message: "No KYC needed: purchases are capped on-chain per account" });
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
  return json({ id: customerId(t.sub, b.memo) }, 202);
}

const customerId = (account: string, memo?: string | null) => (memo ? `${account}:${String(memo).slice(0, 64)}` : account);

export async function DELETE(req: Request) {
  if (!auth(req)) return fail("SEP-12 needs a SEP-10 token", 403);
  return new Response(null, { status: 200 });
}

// SEP-12, minimal. Titian bounds risk with on-chain buyer limits (100 USDC, rising with
// proven purchases, max 1,000), so below those limits no customer fields are required.
// Wallets that check SEP-12 before a deposit get a clear ACCEPTED instead of a missing server.
import { verifyJwt } from "@/lib/anchor";
import { fail, json } from "@/lib/http";

const auth = (req: Request) => verifyJwt(req.headers.get("authorization"));

export async function GET(req: Request) {
  const t = auth(req);
  if (!t) return fail("SEP-10 token required", 403);
  return json({ id: t.sub, status: "ACCEPTED", fields: {}, message: "No KYC needed: purchases are capped on-chain per account" });
}

export async function PUT(req: Request) {
  const t = auth(req);
  if (!t) return fail("SEP-10 token required", 403);
  return json({ id: t.sub }, 202);
}

export async function DELETE(req: Request) {
  if (!auth(req)) return fail("SEP-10 token required", 403);
  return new Response(null, { status: 200 });
}

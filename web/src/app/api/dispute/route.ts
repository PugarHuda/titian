// A buyer who paid but cannot prove it freezes their order for the arbiter. Signed in with
// SEP-10, so only the order's own recipient can raise it through the anchor.
import { verifyJwt } from "@/lib/anchor";
import { fail, ipOf, json, limited } from "@/lib/http";
import { contractError, dispute, intentView } from "@/lib/relay";

export async function POST(req: Request) {
  if (await limited(`dispute:${ipOf(req)}`, 20, 600)) return fail("too many requests from here: try again in a few minutes", 429);
  const b = await req.json();
  const t = verifyJwt(b.token);
  if (!t) return fail("sign in with your wallet first (your session may have expired)", 403);
  try {
    const i = await intentView(Number(b.intentId));
    if (i.recipient !== t.sub) return fail("this is not your order", 403);
    if (i.disputed) return json({ ok: true });
    return json({ ok: true, hash: await dispute(i.intentId) });
  } catch (e) {
    return fail(contractError(e));
  }
}

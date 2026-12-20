// Demo rail only: simulates the bank transfer and has the demo attestor sign the claim.
import { signDemoClaim } from "@/lib/demoAttest";
import { fail, ipOf, json, limited } from "@/lib/http";
import { contractError, fulfill, intentView } from "@/lib/relay";

export async function POST(req: Request) {
  if (await limited(`prove-demo:${ipOf(req)}`, 20, 600)) return fail("too many requests from here: try again in a few minutes", 429);
  const { intentId } = await req.json();
  try {
    const i = await intentView(Number(intentId));
    if (i.provider !== "demo") return fail("this intent is on a real payment rail: prove it with Reclaim");
    const proof = await signDemoClaim({ intentId: i.intentId, amount: i.fiatDue, currency: i.currency, recipient: i.payee });
    const hash = await fulfill(i.intentId, proof);
    return json({ ok: true, hash, claim: { context: proof.context.toString(), owner: proof.owner.toString() } });
  } catch (e) {
    return fail(contractError(e));
  }
}

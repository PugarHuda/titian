// The anchor's Fystack treasury, public: balance, the policy that governs it, recent movements,
// and Gaian's reference rates for the markets it can pay out to.
import { gaianRates } from "@/lib/gaian";
import { fail, json } from "@/lib/http";
import { policyCheck, treasuryReady, treasuryStatus } from "@/lib/treasury";

export async function GET(req: Request) {
  if (!treasuryReady()) return fail("the Fystack treasury is not configured on this deployment", 503);
  if (new URL(req.url).searchParams.get("check") === "policy") {
    const c = await policyCheck();
    return json(c, c.ok ? 200 : 500);
  }
  const [t, rates] = await Promise.all([treasuryStatus(), gaianRates().catch(() => ({}))]);
  return json({ ...t, gaianRates: rates });
}

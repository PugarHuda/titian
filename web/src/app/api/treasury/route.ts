// The anchor's Fystack treasury, public: balance, the policy that governs it, recent movements,
// and Gaian's reference rates for the markets it can pay out to.
import { gaianRates } from "@/lib/gaian";
import { fail, json } from "@/lib/http";
import { treasuryReady, treasuryStatus } from "@/lib/treasury";

export async function GET() {
  if (!treasuryReady()) return fail("the Fystack treasury is not configured on this deployment", 503);
  const [t, rates] = await Promise.all([treasuryStatus(), gaianRates().catch(() => ({}))]);
  return json({ ...t, gaianRates: rates });
}

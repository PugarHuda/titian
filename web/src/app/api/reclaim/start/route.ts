// Starts a Reclaim Builder verification session for a real payment rail. The session context
// carries the intent id as contextMessage, which the contract checks, so the resulting proof
// only settles this intent. Results arrive at /api/reclaim/callback through the org's
// callback subscription (registered once in Reclaim Builder).
import { fail, json, originOf } from "@/lib/http";
import { intentView } from "@/lib/relay";

const BUILDER = "https://build.reclaimprotocol.org";

export async function POST(req: Request) {
  const { intentId } = await req.json();
  const i = await intentView(Number(intentId));
  const providerId = process.env[`RECLAIM_PROVIDER_${i.provider.toUpperCase()}`];
  const token = process.env.RECLAIM_ORG_TOKEN;
  if (!token || !providerId) return fail(`Reclaim is not configured for the ${i.provider} rail on this deployment`, 501);
  const r = await fetch(`${BUILDER}/verifications/sessions`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: JSON.stringify({ providers: [{ providerId }], context: { contextAddress: "0x0", contextMessage: String(i.intentId) } }),
  });
  const s = await r.json();
  if (!r.ok) return fail(`Reclaim: ${s.title ?? s.detail ?? r.status}`, 502);
  const url = new URL(s.verificationUrl);
  url.searchParams.set("redirectUrl", originOf(req));
  return json({ requestUrl: url.toString(), sessionId: s.id });
}

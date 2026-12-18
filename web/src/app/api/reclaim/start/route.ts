// Starts a Reclaim zkTLS session for a real payment rail. The claim context carries the
// intent id, which the contract checks, so the resulting proof only settles this intent.
import { ReclaimProofRequest } from "@reclaimprotocol/js-sdk";
import { fail, json, originOf } from "@/lib/http";
import { intentView } from "@/lib/relay";

export async function POST(req: Request) {
  const { intentId } = await req.json();
  const i = await intentView(Number(intentId));
  const providerId = process.env[`RECLAIM_PROVIDER_${i.provider.toUpperCase()}`];
  const { RECLAIM_APP_ID: appId, RECLAIM_APP_SECRET: appSecret } = process.env;
  if (!appId || !appSecret || !providerId) return fail(`Reclaim is not configured for the ${i.provider} rail on this deployment`, 501);
  const r = await ReclaimProofRequest.init(appId, appSecret, providerId);
  r.setContext("0x0", String(i.intentId));
  r.setAppCallbackUrl(`${originOf(req)}/api/reclaim/callback?intent=${i.intentId}`, true);
  return json({ requestUrl: await r.getRequestUrl(), statusUrl: r.getStatusUrl(), config: r.toJsonString() });
}

// Receives a Reclaim proof (from Reclaim's callback or from the browser) and settles the
// intent. No trust in this server is needed: the contract re-verifies everything.
import { toProofArg } from "@/lib/demoAttest";
import { fail, json } from "@/lib/http";
import { contractError, fulfill } from "@/lib/relay";

type ReclaimProof = { claimData: { provider: string; parameters: string; context: string; owner: string; timestampS: number; epoch: number }; signatures: string[] };

export async function POST(req: Request) {
  const intent = Number(new URL(req.url).searchParams.get("intent"));
  const raw = await req.text();
  let parsed: ReclaimProof | ReclaimProof[];
  try {
    parsed = JSON.parse(raw.startsWith("%7B") || raw.startsWith("%5B") ? decodeURIComponent(raw) : raw);
  } catch {
    return fail("body is not a Reclaim proof");
  }
  const proof = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!proof?.claimData || !proof.signatures?.length) return fail("body is not a Reclaim proof");
  try {
    const hash = await fulfill(intent, toProofArg(proof.claimData, proof.signatures[0]));
    return json({ ok: true, hash });
  } catch (e) {
    return fail(contractError(e));
  }
}

// Dispute evidence and panel votes. GET is public (the panel and both parties read it);
// POST adds a buyer's note through the anchor, signed in with SEP-10.
import { verifyJwt } from "@/lib/anchor";
import { fail, ipOf, json, limited } from "@/lib/http";
import { readClient } from "@/lib/ramp";
import { addEvidence, contractError, intentView } from "@/lib/relay";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("intent") ?? "";
  if (!/^\d{1,12}$/.test(q)) return fail("pass intent=N");
  const id = BigInt(q);
  const c = await readClient();
  const [ev, v, p, r] = await Promise.all([c.evidence({ intent_id: id }), c.votes({ intent_id: id }), c.panel({ intent_id: id }), c.ruling({ intent_id: id })]);
  const ruling = r.result as { to_buyer: boolean; at: bigint; appellant?: string | null; appeal_bond: bigint } | undefined | null;
  return json({
    evidence: ev.result.map((e: { by: string; note: Buffer; at: bigint }) => ({ by: e.by, note: Buffer.from(e.note).toString("utf8"), at: Number(e.at) })),
    votes: { buyer: v.result.buyer, seller: v.result.seller },
    panel: p.result,
    // large orders: a ruling waits 24 h for an appeal before anyone can execute it
    ruling: ruling ? { toBuyer: ruling.to_buyer, at: Number(ruling.at), appellant: ruling.appellant ?? null, bond: Number(ruling.appeal_bond) / 1e7 } : null,
  });
}

export async function POST(req: Request) {
  const b = await req.json();
  const t = verifyJwt(b.token);
  if (!t) return fail("sign in with your wallet first (your session may have expired)", 403);
  if (await limited(`ev:${ipOf(req)}`, 10, 600)) return fail("too many notes: try again in a few minutes", 429);
  const note = String(b.note ?? "").trim();
  if (!note || Buffer.byteLength(note) > 512) return fail("write a note of up to 512 bytes");
  try {
    const i = await intentView(Number(b.intentId));
    if (i.recipient !== t.sub) return fail("this is not your order", 403);
    return json({ ok: true, hash: await addEvidence(i.intentId, note) });
  } catch (e) {
    return fail(contractError(e));
  }
}

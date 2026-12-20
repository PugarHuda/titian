// Fystack webhooks (deposit.confirmed, withdrawal.*), verified with the workspace's Ed25519 key
// before anything is recorded. A confirmed treasury deposit lets a cash-out settle at once.
import { fy, webhookValid } from "@/lib/fystack";
import { fail, json, kv } from "@/lib/http";

let pub = "";
export async function POST(req: Request) {
  const event = await req.json().catch(() => null);
  const sig = req.headers.get("x-webhook-signature") ?? "";
  if (!event || !sig) return fail("signed event required", 400);
  pub ||= (await fy<{ public_key: string }>("GET", `/workspaces/${process.env.FYSTACK_WORKSPACE}/webhook-verification-key`)).public_key;
  if (!webhookValid(pub, event, sig)) return fail("bad signature", 401);
  const e = event as { event?: string; payload?: { idempotency_key?: string; tx_hash?: string; id?: string; status?: string; amount?: string; wallet_id?: string } };
  const p = e.payload ?? {};
  const seen = p.idempotency_key ? await kv([["SET", `titian:fystack:seen:${p.idempotency_key}`, "1", "NX", "EX", "604800"]]) : null;
  if (seen && seen[0] !== "OK") return json({ ok: true, duplicate: true });
  const cmds: string[][] = [["LPUSH", "titian:fystack:events", JSON.stringify({ event: e.event, at: Date.now(), id: p.id, status: p.status, amount: p.amount, hash: p.tx_hash })], ["LTRIM", "titian:fystack:events", "0", "49"]];
  if (e.event === "deposit.confirmed" && p.tx_hash) cmds.push(["SET", `titian:fystack:deposit:${p.tx_hash}`, JSON.stringify({ id: p.id, status: "confirmed", amount: p.amount, wallet_id: p.wallet_id }), "EX", "86400"]);
  await kv(cmds);
  return json({ ok: true });
}

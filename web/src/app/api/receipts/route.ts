// Every settlement and slashed bond, read from contract events. No database: the RPC keeps
// about a week of events, which is the window this page shows.
import { connection } from "next/server";
import { rpc, scValToNative } from "@stellar/stellar-sdk";
import { CONTRACT_ID, RPC_URL } from "@/lib/config";
import { json } from "@/lib/http";

const KINDS = new Set(["intent_fulfilled", "bond_slashed", "vote_cast", "intent_disputed"]);

export async function GET() {
  await connection();
  const server = new rpc.Server(RPC_URL);
  const latest = (await server.getLatestLedger()).sequence;
  const out: Record<string, unknown>[] = [];
  let cursor: string | undefined;
  // each request scans a fixed window of ledgers (about 10,000), so keep following the
  // cursor, through empty pages too, until it reaches the latest ledger
  for (let page = 0; page < 30; page++) {
    const r = await server.getEvents(
      cursor
        ? { cursor, filters: [{ type: "contract", contractIds: [CONTRACT_ID] }], limit: 200 }
        : { startLedger: Math.max(1, latest - 110_000), filters: [{ type: "contract", contractIds: [CONTRACT_ID] }], limit: 200 },
    );
    for (const e of r.events) {
      const kind = String(scValToNative(e.topic[0]));
      if (!KINDS.has(kind)) continue;
      const v = scValToNative(e.value) as Record<string, unknown>;
      out.push({
        kind,
        intentId: Number(scValToNative(e.topic[1])),
        tx: e.txHash,
        at: e.ledgerClosedAt,
        recipient: v.recipient ?? null,
        amount: v.amount !== undefined ? Number(v.amount) / 1e7 : null,
        by: v.payment_id !== undefined ? Buffer.from(v.payment_id as Uint8Array).toString("utf8") : (v.arbiter ?? v.by ?? v.seller ?? null),
        toBuyer: v.to_buyer ?? null,
      });
    }
    cursor = r.cursor;
    if (r.events.length < 200 && Number(BigInt(cursor.split("-")[0]) >> 32n) >= latest) break;
  }
  return json({ events: out.reverse() });
}

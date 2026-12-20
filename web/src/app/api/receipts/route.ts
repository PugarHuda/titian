// Every settlement, vote and slashed bond of the last week, from contract events.
import { connection } from "next/server";
import { json } from "@/lib/http";
import { contractEvents } from "@/lib/events";

const KINDS = new Set(["intent_fulfilled", "bond_slashed", "vote_cast", "intent_disputed", "ruled", "appealed"]);

export async function GET() {
  await connection();
  const out = (await contractEvents())
    .filter((e) => KINDS.has(e.kind))
    .map(({ kind, id, tx, at, v }) => ({
      kind,
      intentId: id,
      tx,
      at,
      recipient: v.recipient ?? null,
      amount: v.amount !== undefined ? Number(v.amount) / 1e7 : v.bond !== undefined ? Number(v.bond) / 1e7 : null,
      by: v.payment_id !== undefined ? Buffer.from(v.payment_id as Uint8Array).toString("utf8") : (v.arbiter ?? v.by ?? v.seller ?? null),
      toBuyer: v.to_buyer ?? null,
    }));
  return json({ events: out.reverse() });
}

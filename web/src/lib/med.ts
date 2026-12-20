// Like Brazil's Pix MED (Mecanismo Especial de Devolução): a seller whose incoming transfer was
// reversed after the USDC was released can report it, within 72 hours of the release, for an
// order they really sold. The report is public, names the seller, and keeps the buyer from
// reserving through this anchor for 30 days. It moves no money: the contract already paid out.
import { contractEvents } from "./events.ts";
import { CONTRACT_ID } from "./config.ts";
import { kv } from "./http.ts";
import { readClient } from "./ramp.ts";

export const MED_WINDOW = 72 * 3600;
const DAYS_30 = 30 * 86400;
type Report = { intentId: number; seller: string; buyer: string; at: number; note: string };
const k = (buyer: string) => `titian:med:${buyer}`;

/** Which order a report names, checked against the contract's own events. */
export async function medOrder(intentId: number, now = Date.now()) {
  const ev = await contractEvents();
  const sig = ev.find((e) => e.kind === "intent_signaled" && e.id === intentId);
  const ful = ev.find((e) => e.kind === "intent_fulfilled" && e.id === intentId);
  if (!sig || !ful) throw new Error("no order with that number settled in the last week");
  if ((now - Date.parse(ful.at)) / 1000 > MED_WINDOW) throw new Error("the 72-hour window after the release has closed");
  const offer = (await (await readClient()).offer({ offer_id: BigInt(sig.v.offer_id as bigint) })).result;
  return { seller: String(offer.seller), buyer: String(sig.v.recipient), releasedAt: ful.at };
}

export async function report(seller: string, intentId: number, note: string) {
  const o = await medOrder(intentId);
  if (o.seller !== seller) throw new Error("only the seller of that order can report it");
  // one report per order, kept 30 days
  const first = await kv([["SET", `titian:med:order:${CONTRACT_ID}:${intentId}`, "1", "NX", "EX", String(DAYS_30)]]);
  if (!first || first[0] !== "OK") throw new Error("that order is already reported");
  const r: Report = { intentId, seller, buyer: o.buyer, at: Math.floor(Date.now() / 1000), note: note.slice(0, 280) };
  await kv([["RPUSH", k(o.buyer), JSON.stringify(r)], ["EXPIRE", k(o.buyer), String(DAYS_30)]]);
  return r;
}

export async function reportsOf(buyer: string): Promise<Report[]> {
  const raw = (await kv([["LRANGE", k(buyer), "0", "-1"]]))?.[0];
  const now = Date.now() / 1000;
  return Array.isArray(raw) ? raw.map((x) => JSON.parse(String(x)) as Report).filter((r) => now - r.at < DAYS_30) : [];
}

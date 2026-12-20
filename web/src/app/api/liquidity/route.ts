import { after } from "next/server";
import { json } from "@/lib/http";
import { eurFloat, topUpEur } from "@/lib/liquidity";

export const maxDuration = 60;

// GET: the demo EUR float. POST: top it up in the background if it is low (idempotent, locked).
export async function GET() {
  return json({ eur: await eurFloat() });
}

export async function POST() {
  after(() => topUpEur().then((r) => console.log("liquidity", r), (e) => console.error("liquidity", e)));
  return json({ ok: true });
}

import { connection } from "next/server";
import { json } from "@/lib/http";
import { stats } from "@/lib/stats";

export async function GET() {
  await connection();
  // sums of 7-decimal amounts pick up float noise (291.2700000000002): USDC has 7 decimals
  return json(JSON.parse(JSON.stringify(await stats(), (_, v) => (typeof v === "number" && !Number.isInteger(v) ? Math.round(v * 1e7) / 1e7 : v))));
}

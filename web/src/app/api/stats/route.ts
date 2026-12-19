import { connection } from "next/server";
import { json } from "@/lib/http";
import { stats } from "@/lib/stats";

export async function GET() {
  await connection();
  return json(await stats());
}

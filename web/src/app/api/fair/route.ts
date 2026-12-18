import { fail, json } from "@/lib/http";
import { readClient } from "@/lib/ramp";


export async function GET(req: Request) {
  const c = new URL(req.url).searchParams.get("c") ?? "";
  if (!/^[A-Z]{3}$/.test(c)) return fail("currency must be a 3-letter code");
  try {
    const r = await (await readClient()).fair_price({ currency: c });
    return json({ currency: c, fair: Number(r.result) / 1e7 });
  } catch {
    return fail(`the Reflector oracle has no ${c} rate on testnet`, 404);
  }
}

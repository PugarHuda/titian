import { RAILS } from "@/lib/config";
import { json } from "@/lib/http";
import { connection } from "next/server";
import { listOffers, readClient } from "@/lib/ramp";


export async function GET() {
  await connection();
  const [offers, c] = await Promise.all([listOffers(), readClient()]);
  const cfg = (await c.config()).result;
  const currencies = [...new Set(offers.map((o) => o.currency))];
  const fair = Object.fromEntries(
    await Promise.all(currencies.map(async (cur) => [cur, Number((await c.fair_price({ currency: cur })).result) / 1e7])),
  );
  const reps = Object.fromEntries(
    await Promise.all([...new Set(offers.map((o) => o.seller))].map(async (s) => [s, (await c.reputation({ seller: s })).result])),
  );
  return json({
    feeBps: Number(cfg.fee_bps),
    arbiter: cfg.arbiter,
    offers: offers.map((o) => ({
      id: o.id,
      seller: o.seller,
      currency: o.currency,
      price: Number(o.price_e7) / 1e7,
      fair: fair[o.currency],
      provider: o.provider,
      rail: RAILS[o.provider]?.label ?? o.provider,
      available: Number(o.available) / 1e7,
      fills: reps[o.seller]?.fills ?? 0,
      volume: Number(reps[o.seller]?.volume ?? 0) / 1e7,
    })),
  });
}

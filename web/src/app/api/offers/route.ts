import { anchorKeypair } from "@/lib/anchor";
import { demoSellerKey } from "@/lib/escrow";
import { RAILS } from "@/lib/config";
import { json } from "@/lib/http";
import { connection } from "next/server";
import { listOffers, readClient } from "@/lib/ramp";


// ?seller=G… lists all of that seller's offers, including ones with only a bond or open
// orders left, so they can be closed.
export async function GET(req: Request) {
  await connection();
  const seller = new URL(req.url).searchParams.get("seller");
  const [all, c] = await Promise.all([listOffers(!!seller), readClient()]);
  const offers = seller ? all.filter((o) => o.seller === seller) : all;
  const [cfgR, poolR] = await Promise.all([c.config(), c.pool()]);
  const cfg = cfgR.result;
  const currencies = [...new Set(offers.map((o) => o.currency))];
  const fair = Object.fromEntries(
    await Promise.all(currencies.map(async (cur) => [cur, Number((await c.fair_price({ currency: cur })).result) / 1e7])),
  );
  const reps = Object.fromEntries(
    await Promise.all([...new Set(offers.map((o) => o.seller))].map(async (s) => [s, (await c.reputation({ seller: s })).result])),
  );
  const optimistic = Object.fromEntries(
    await Promise.all(offers.map(async (o) => [o.id, (await c.optimistic_window({ offer_id: BigInt(o.id) })).result ?? null])),
  );
  return json({
    feeBps: Number(cfg.fee_bps),
    bondBps: Number(cfg.bond_bps),
    arbiters: cfg.arbiters,
    arbiterK: Number(cfg.arbiter_k),
    pool: poolR.result,
    jurorStake: Number(cfg.juror_stake) / 1e7,
    anchor: anchorKeypair().publicKey(),
    offers: offers.map((o) => ({
      id: o.id,
      seller: o.seller,
      currency: o.currency,
      price: Number(o.price_e7) / 1e7,
      fair: fair[o.currency],
      provider: o.provider,
      rail: RAILS[o.provider]?.label ?? o.provider,
      available: Number(o.available) / 1e7,
      locked: Number(o.locked) / 1e7,
      bond: Number(o.bond) / 1e7,
      min: Number(o.min_order) / 1e7,
      max: Number(o.max_order) / 1e7,
      gated: !!o.gate,
      premiumBps: o.premium_bps ?? null,
      paused: o.paused,
      sold: Number(o.sold) / 1e7,
      expires: Number(o.expires),
      // seconds the seller gives themselves to object to an unproven "I paid"; null = proof only
      optimistic: optimistic[o.id] == null ? null : Number(optimistic[o.id]),
      fills: reps[o.seller]?.fills ?? 0,
      volume: Number(reps[o.seller]?.volume ?? 0) / 1e7,
      // average minutes from reservation to release, and disputes the panel ruled against them
      avgMin: reps[o.seller]?.fills ? Math.round(Number(reps[o.seller].secs) / reps[o.seller].fills / 60) : null,
      lost: reps[o.seller]?.lost ?? 0,
      // the anchor's own testnet seller, topped up for judge mode: not a market maker
      demo: o.seller === demoSellerKey(),
    })),
  });
}

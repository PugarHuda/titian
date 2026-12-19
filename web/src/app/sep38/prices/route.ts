import { fail, json } from "@/lib/http";
import { USDC_ASSET, fiatOf, priceOrder } from "@/lib/quotes";

/** Indicative prices for what a `sell_asset` amount can buy. Only fiat -> USDC is offered. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const sell = Number(q.get("sell_amount"));
  const cur = fiatOf(q.get("sell_asset"));
  if (!(sell > 0)) return fail("sell_amount must be a positive number");
  if (!cur) return json({ buy_assets: [] });
  const p = await priceOrder(cur, sell);
  return json({ buy_assets: p ? [{ asset: USDC_ASSET, price: p.price, decimals: 7 }] : [] });
}

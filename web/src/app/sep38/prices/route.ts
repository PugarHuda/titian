import { fail, json } from "@/lib/http";
import { listOffers } from "@/lib/ramp";
import { USDC_ASSET, fiatAsset, fiatOf, priceOrder, priceSell } from "@/lib/quotes";

/** Indicative prices for what a `sell_asset` amount can buy: fiat -> USDC from live offers,
 * USDC -> fiat at the oracle rate a cash-out offer lists at. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const sell = Number(q.get("sell_amount"));
  if (!(sell > 0)) return fail("sell_amount must be a positive number");
  const cur = fiatOf(q.get("sell_asset"));
  if (cur) {
    const p = await priceOrder(cur, sell);
    return json({ buy_assets: p ? [{ asset: USDC_ASSET, price: p.price, decimals: 7 }] : [] });
  }
  if (q.get("sell_asset") !== USDC_ASSET) return json({ buy_assets: [] });
  const currencies = [...new Set((await listOffers()).map((o) => o.currency))];
  const out = await Promise.all(currencies.map(async (c) => ({ c, p: await priceSell(c, sell).catch(() => null) })));
  return json({ buy_assets: out.flatMap(({ c, p }) => (p ? [{ asset: fiatAsset(c), price: p.price, decimals: 2 }] : [])) });
}

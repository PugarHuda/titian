import { fail, json } from "@/lib/http";
import { USDC_ASSET, fiatOf, priceOrder } from "@/lib/quotes";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const cur = fiatOf(q.get("sell_asset"));
  if (!cur || q.get("buy_asset") !== USDC_ASSET) return fail("only iso4217:<fiat> -> USDC is supported");
  const sell = Number(q.get("sell_amount")) || undefined;
  const buy = Number(q.get("buy_amount")) || undefined;
  if (!!sell === !!buy) return fail("pass exactly one of sell_amount or buy_amount");
  const p = await priceOrder(cur, sell, buy);
  if (!p) return fail(`no seller is offering USDC for ${cur} right now`, 404);
  const { offerId: _o, ...rest } = p;
  return json(rest);
}

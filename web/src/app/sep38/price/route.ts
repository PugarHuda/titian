import { fail, json } from "@/lib/http";
import { pricePair } from "@/lib/quotes";

export async function GET(req: Request) {
  const q = new URL(req.url).searchParams;
  const sell = Number(q.get("sell_amount")) || undefined;
  const buy = Number(q.get("buy_amount")) || undefined;
  if (!!sell === !!buy) return fail("pass exactly one of sell_amount or buy_amount");
  const p = await pricePair(q.get("sell_asset"), q.get("buy_asset"), sell, buy);
  if (p === undefined) return fail("only iso4217:<fiat> <-> USDC is supported");
  if (!p) return fail("no price for this pair right now", 404);
  const { offerId: _o, ...rest } = p as typeof p & { offerId?: number };
  return json(rest);
}

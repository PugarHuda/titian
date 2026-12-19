// Firm quotes without a database: the quote id is a signed token carrying the quote itself.
// A SEP-24 deposit started with `quote_id` reserves the quoted offer at the quoted size.
import { signJwt, verifyJwt } from "@/lib/anchor";
import { body, fail, json, originOf } from "@/lib/http";
import { USDC_ASSET, fiatOf, priceOrder } from "@/lib/quotes";

const TTL = 600;

export async function POST(req: Request) {
  const auth = verifyJwt(req.headers.get("authorization"));
  if (!auth) return fail("authentication_required", 403);
  const b = await body(req);
  const cur = fiatOf(b.sell_asset);
  if (!cur || b.buy_asset !== USDC_ASSET) return fail("only iso4217:<fiat> -> USDC is supported");
  const sell = Number(b.sell_amount) || undefined;
  const buy = Number(b.buy_amount) || undefined;
  if (!!sell === !!buy) return fail("pass exactly one of sell_amount or buy_amount");
  const p = await priceOrder(cur, sell, buy);
  if (!p) return fail(`no seller is offering USDC for ${cur} right now`, 404);
  const expires_at = new Date(Date.now() + TTL * 1000).toISOString();
  const quote = { expires_at, sell_asset: b.sell_asset, buy_asset: USDC_ASSET, ...p };
  const id = signJwt({ sub: auth.sub, typ: "quote", quote }, TTL, originOf(req));
  return json({ id, ...quote, offerId: undefined });
}

export const OPTIONS = () => new Response(null, { headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST" } });

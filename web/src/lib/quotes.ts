// SEP-38 pricing from live offers. Price = fiat per 1 USDC from the cheapest offer that can
// fill the order; the protocol fee is taken in USDC on release.
import { USDC_ISSUER } from "./config.ts";
import { listOffers, readClient } from "./ramp.ts";

export const USDC_ASSET = `stellar:USDC:${USDC_ISSUER}`;
export const fiatAsset = (c: string) => `iso4217:${c}`;
export const fiatOf = (asset: string | null) => asset?.match(/^iso4217:([A-Z]{3})$/)?.[1] ?? null;

export async function feeBps(): Promise<number> {
  return Number((await (await readClient()).config()).result.fee_bps);
}

export async function bestOffer(currency: string, usdc = 0) {
  const offers = (await listOffers()).filter((o) => o.currency === currency && Number(o.available) / 1e7 >= usdc);
  offers.sort((a, b) => Number(a.price_e7 - b.price_e7));
  return offers[0] ?? null;
}

const r = (v: number, d: number) => (Math.floor(v * 10 ** d) / 10 ** d).toFixed(d);

/** Prices an order given either side. Amounts are decimal strings, as SEP-38 wants. */
export async function priceOrder(currency: string, sell?: number, buy?: number) {
  const bps = await feeBps();
  const k = 1 - bps / 10_000;
  // first pass at a nominal size to find a price, then re-pick for the real size
  let offer = await bestOffer(currency);
  if (!offer) return null;
  const est = sell ? sell / (Number(offer.price_e7) / 1e7) : (buy ?? 0) / k;
  offer = await bestOffer(currency, est);
  if (!offer) return null;
  const price = Number(offer.price_e7) / 1e7;
  const gross = sell ? sell / price : (buy ?? 0) / k;
  const fee = gross * (bps / 10_000);
  const net = gross - fee;
  const sellAmt = sell ?? Math.ceil(gross * price * 100) / 100;
  return {
    offerId: offer.id,
    price: r(price, 7),
    total_price: r(sellAmt / net, 7),
    sell_amount: sellAmt.toFixed(2),
    buy_amount: r(net, 7),
    fee: { total: r(fee, 7), asset: USDC_ASSET },
  };
}

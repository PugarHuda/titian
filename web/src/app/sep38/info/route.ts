import { json } from "@/lib/http";
import { listOffers } from "@/lib/ramp";
import { USDC_ASSET, fiatAsset } from "@/lib/quotes";

export async function GET() {
  const currencies = [...new Set((await listOffers()).map((o) => o.currency))];
  return json({
    assets: [
      { asset: USDC_ASSET },
      ...currencies.map((c) => ({
        asset: fiatAsset(c),
        sell_delivery_methods: [{ name: "bank_transfer", description: "Pay a peer seller by bank transfer, proven with zkTLS" }],
        buy_delivery_methods: [{ name: "bank_transfer", description: "A local buyer pays your bank and proves it with zkTLS" }],
      })),
    ],
  });
}

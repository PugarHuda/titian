import { fail, json } from "@/lib/http";
import { readClient } from "@/lib/ramp";
import { contract } from "@stellar/stellar-sdk";
import { PASSPHRASE, REFLECTOR_CEX, RPC_URL } from "@/lib/config";

type Cex = { lastprice: (a: { asset: { tag: "Other"; values: [string] } }) => Promise<{ result: { price: bigint; timestamp: bigint } | null }> };
/** XLM in USD from Reflector's CEX feed, refused when older than 15 minutes. */
async function xlmUsd() {
  const c = (await contract.Client.from({ contractId: REFLECTOR_CEX, rpcUrl: RPC_URL, networkPassphrase: PASSPHRASE })) as unknown as Cex;
  const p = (await c.lastprice({ asset: { tag: "Other", values: ["XLM"] } })).result;
  if (!p || Date.now() / 1000 - Number(p.timestamp) > 900) return null;
  return { usd: Number(p.price) / 1e14, at: Number(p.timestamp) };
}


export async function GET(req: Request) {
  const c = new URL(req.url).searchParams.get("c") ?? "";
  if (c === "XLM") {
    const x = await xlmUsd().catch(() => null);
    return x ? json({ currency: "XLM", usd: x.usd, at: x.at, oracle: REFLECTOR_CEX }) : fail("Reflector has no fresh XLM price", 404);
  }
  if (!/^[A-Z]{3}$/.test(c)) return fail("currency must be a 3-letter code");
  try {
    const r = await (await readClient()).fair_price({ currency: c });
    return json({ currency: c, fair: Number(r.result) / 1e7 });
  } catch {
    return fail(`the Reflector oracle has no ${c} rate on testnet`, 404);
  }
}

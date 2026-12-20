// A portable, signed copy of an account's on-chain record, so another app can trust it
// without querying Soroban: verify `signature` (ed25519, base64) over the exact `payload`
// string with `signer`, which is the anchor's SIGNING_KEY in /.well-known/stellar.toml.
import { anchorKeypair } from "@/lib/anchor";
import { CONTRACT_ID } from "@/lib/config";
import { fail, ipOf, isAccount, json, limited } from "@/lib/http";
import { readClient } from "@/lib/ramp";

const view = (r: { fills: number; volume: bigint; secs: bigint; lost: number; strikes: number }) => ({
  fills: r.fills,
  volume_usdc: Number(r.volume) / 1e7,
  avg_release_secs: r.fills ? Number(r.secs) / r.fills : null,
  disputes_lost: r.lost,
  strikes: r.strikes,
});

export async function GET(req: Request) {
  if (await limited(`attest:${ipOf(req)}`, 60, 600)) return fail("too many requests from here: try again in a few minutes", 429);
  const a = new URL(req.url).searchParams.get("a") ?? "";
  if (!isAccount(a)) return fail("a must be a G… account");
  const c = await readClient();
  const [seller, buyer] = await Promise.all([c.reputation({ seller: a }), c.buyer_stats({ recipient: a })]);
  const payload = JSON.stringify({
    type: "titian.reputation.v1",
    account: a,
    contract: CONTRACT_ID,
    network: "testnet",
    as_seller: view(seller.result),
    as_buyer: view(buyer.result),
    issued_at: Math.floor(Date.now() / 1000),
    // a record changes with every order: trust a copy for a day, then fetch a fresh one
    valid_until: Math.floor(Date.now() / 1000) + 86_400,
  });
  const kp = anchorKeypair();
  return json({ payload, signer: kp.publicKey(), signature: Buffer.from(kp.sign(Buffer.from(payload))).toString("base64") });
}

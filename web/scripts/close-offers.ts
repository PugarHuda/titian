// Before a redeploy: each seller closes their offers on the current contract, which returns
// the unsold USDC and the bond. Usage: node scripts/close-offers.ts
import fs from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
for (const l of fs.readFileSync(new URL("../../.secrets.env", import.meta.url), "utf8").trim().split("\n")) {
  const [k, v] = l.split(/=(.*)/s);
  process.env[k] = v;
}
const { keyClient, listOffers } = await import("../src/lib/ramp.ts");
const offers = await listOffers(true);
for (const who of ["SELLER_EUR_SECRET", "SELLER_BRL_SECRET"]) {
  const secret = process.env[who]!;
  const me = Keypair.fromSecret(secret).publicKey();
  const c = await keyClient(secret);
  for (const o of offers.filter((o: { seller: string }) => o.seller === me)) {
    const r = await (await c.close_offer({ offer_id: BigInt(o.id) })).signAndSend();
    console.log(`${who} closed offer ${o.id}:`, r.sendTransactionResponse?.hash);
  }
}

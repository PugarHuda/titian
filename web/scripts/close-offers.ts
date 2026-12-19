// Before a redeploy: each seller closes their offers on the current contract, which returns
// the unsold USDC and the bond, and each juror takes their stake back. Usage: node scripts/close-offers.ts
import fs from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
for (const l of fs.readFileSync(new URL("../../.secrets.env", import.meta.url), "utf8").trim().split("\n")) {
  const [k, v] = l.split(/=(.*)/s);
  process.env[k] = v;
}
const { keyClient, listOffers } = await import("../src/lib/ramp.ts");
const offers = await listOffers(true);
for (const who of ["SELLER_EUR_SECRET", "SELLER_BRL_SECRET", "ANCHOR_SECRET"]) {
  const secret = process.env[who]!;
  const me = Keypair.fromSecret(secret).publicKey();
  const c = await keyClient(secret);
  for (const o of offers.filter((o: { seller: string; closed: boolean }) => o.seller === me && !o.closed)) {
    try {
      const r = await (await c.close_offer({ offer_id: BigInt(o.id) })).signAndSend();
      console.log(`${who} closed offer ${o.id}:`, r.sendTransactionResponse?.hash);
    } catch {
      console.log(`${who}: offer ${o.id} still has an open order, left on the old contract`);
    }
  }
}
for (const who of ["ADMIN_SECRET", "ARB1_SECRET", "ARB2_SECRET", "SELLER_EUR_SECRET", "SELLER_BRL_SECRET"]) {
  const secret = process.env[who]!;
  const c = await keyClient(secret);
  try {
    await (await c.leave_panel({ who: Keypair.fromSecret(secret).publicKey() })).signAndSend();
    console.log(`${who} left the juror pool`);
  } catch {
    console.log(`${who}: not in the pool, or on an open case`);
  }
}

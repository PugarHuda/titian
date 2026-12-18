// End-to-end check on testnet: anchor reserves USDC for a fresh buyer, the demo attestor
// signs the payment claim, the contract verifies it and pays the buyer.
// usage: node scripts/smoke.ts
import fs from "node:fs";
import { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
for (const l of fs.readFileSync(new URL("../../.secrets.env", import.meta.url), "utf8").trim().split("\n")) {
  const [k, v] = l.split(/=(.*)/s);
  process.env[k] = v;
}
const { HORIZON_URL, PASSPHRASE, USDC_ISSUER, fmtFiat } = await import("../src/lib/config.ts");
const { keyClient, listOffers } = await import("../src/lib/ramp.ts");
const { signDemoClaim } = await import("../src/lib/demoAttest.ts");

const horizon = new Horizon.Server(HORIZON_URL);
const buyer = Keypair.random();
await fetch(`https://friendbot.stellar.org?addr=${buyer.publicKey()}`);
const acct = await horizon.loadAccount(buyer.publicKey());
const t = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
  .addOperation(Operation.changeTrust({ asset: new Asset("USDC", USDC_ISSUER) })).setTimeout(60).build();
t.sign(buyer);
await horizon.submitTransaction(t);

const offer = (await listOffers()).find((o) => o.provider === "demo")!;
const anchor = await keyClient(process.env.ANCHOR_SECRET!);
const anchorPub = Keypair.fromSecret(process.env.ANCHOR_SECRET!).publicKey();
const sig = await anchor.signal_intent({ caller: anchorPub, recipient: buyer.publicKey(), offer_id: BigInt(offer.id), amount: 5n * 10_000_000n, sep24_ref: undefined });
const intentId = (await sig.signAndSend()).result as bigint;
const intent = (await anchor.intent({ intent_id: intentId })).result;
console.log(`intent ${intentId}: pay ${fmtFiat(intent.fiat_due)} ${offer.currency} to ${offer.payee}`);

const proof = await signDemoClaim({ intentId, amount: fmtFiat(intent.fiat_due), currency: offer.currency, recipient: offer.payee });
const ful = await anchor.fulfill({ intent_id: intentId, p: proof });
const sent = await ful.signAndSend();
console.log("fulfill tx:", sent.sendTransactionResponse?.hash);
const bal = (await horizon.loadAccount(buyer.publicKey())).balances.find((b) => "asset_code" in b && b.asset_code === "USDC");
console.log("buyer USDC:", bal?.balance);

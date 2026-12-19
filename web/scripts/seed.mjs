// Seeds a freshly deployed Titian ramp on testnet: registers the demo rail, gives the
// demo sellers testnet USDC (swapped from XLM on the testnet DEX) and opens their offers.
// usage: node scripts/seed.mjs <CONTRACT_ID>
import fs from "node:fs";
import { Asset, BASE_FEE, Horizon, Keypair, Networks, Operation, TransactionBuilder, contract } from "@stellar/stellar-sdk";
import { sealPayee } from "../src/lib/seal.ts";

const CID = process.argv[2];
const env = Object.fromEntries(
  fs.readFileSync(new URL("../../.secrets.env", import.meta.url), "utf8").trim().split("\n").map((l) => l.split(/=(.*)/s).slice(0, 2)),
);
process.env.ANCHOR_SECRET = env.ANCHOR_SECRET; // payee boxes are sealed for the anchor
process.env.TITIAN_SEAL_KEY = env.TITIAN_SEAL_KEY;
const RPC = "https://soroban-testnet.stellar.org";
const PASS = Networks.TESTNET;
const horizon = new Horizon.Server("https://horizon-testnet.stellar.org");
const USDC = new Asset("USDC", "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5");
const b = (s) => Buffer.from(s, "utf8");
const hex = (h) => Buffer.from(h.replace(/^0x/, ""), "hex");

const client = (secret) => {
  const kp = Keypair.fromSecret(secret);
  return contract.Client.from({ contractId: CID, rpcUrl: RPC, networkPassphrase: PASS, publicKey: kp.publicKey(), ...contract.basicNodeSigner(kp, PASS) });
};

async function classic(secret, ops) {
  const kp = Keypair.fromSecret(secret);
  const acct = await horizon.loadAccount(kp.publicKey());
  const tx = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: PASS }).setTimeout(60);
  ops.forEach((o) => tx.addOperation(o));
  const t = tx.build();
  t.sign(kp);
  return horizon.submitTransaction(t);
}

const admin = await client(env.ADMIN_SECRET);
await (
  await admin.set_provider({
    name: "demo",
    spec: {
      provider_hash: b(env.DEMO_PROVIDER_HASH),
      attestors: [hex(env.DEMO_ATTESTOR_ADDR)],
      amount_key: b("amount"),
      recipient_key: b("recipient"),
      payment_id_key: b("paymentId"),
      currency_key: b("currency"),
      time_key: b("timestamp"),
      fiat_decimals: 2,
      threshold: 1,
    },
  })
).signAndSend();
console.log("demo rail registered");

// dispute panel: 2 of 3 (admin + two arbiter keys), 5% seller bond, 0.25% fee
const pk = (s) => Keypair.fromSecret(s).publicKey();
await (
  await admin.set_policy({
    fee_bps: 25,
    fee_to: pk(env.ADMIN_SECRET),
    arbiters: [pk(env.ADMIN_SECRET), pk(env.ARB1_SECRET), pk(env.ARB2_SECRET)],
    arbiter_k: 2,
    bond_bps: 500,
    base_limit: 100n * 10_000_000n,
    max_limit: 1_000n * 10_000_000n,
  })
).signAndSend();
console.log("policy: 2-of-3 panel, 5% bond");

// the protocol fee goes to the admin account, which needs a USDC trustline to receive it
const adminPub = Keypair.fromSecret(env.ADMIN_SECRET).publicKey();
if (!(await horizon.loadAccount(adminPub)).balances.some((x) => x.asset_code === "USDC")) {
  await classic(env.ADMIN_SECRET, [Operation.changeTrust({ asset: USDC })]);
  console.log("admin USDC trustline added");
}

const sellers = [
  { secret: env.SELLER_EUR_SECRET, currency: "EUR", payee: "DE89-3704-0044-0532-0130-00", premium: 1.01 },
  { secret: env.SELLER_BRL_SECRET, currency: "BRL", payee: "pix:loja-da-ana@titian.demo", premium: 1.015 },
];
for (const s of sellers) {
  const pub = Keypair.fromSecret(s.secret).publicKey();
  const acct = await horizon.loadAccount(pub);
  if (!acct.balances.some((x) => x.asset_code === "USDC")) {
    await classic(s.secret, [
      Operation.changeTrust({ asset: USDC }),
      Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: "3000", destination: pub, destAsset: USDC, destAmount: "500" }),
    ]);
  }
  const c = await client(s.secret);
  const fair = (await c.fair_price({ currency: s.currency })).result;
  const price = BigInt(Math.round(Number(fair) * s.premium));
  const { hash, box } = sealPayee(s.payee);
  const tx = await c.create_offer({ seller: pub, amount: 280n * 10_000_000n, currency: s.currency, price_e7: price, provider: "demo", payee_hash: hash, payee_box: box,
    // orders of 1 to 200 USDC, screened by the anchor (it co-signs every intent)
    terms: { min_order: 10_000_000n, max_order: 200n * 10_000_000n, gate: pk(env.ANCHOR_SECRET) } });
  const { result } = await tx.signAndSend();
  console.log(`offer ${result} ${s.currency} @ ${Number(price) / 1e7} by ${pub}`);
}

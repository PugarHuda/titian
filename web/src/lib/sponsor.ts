// Sponsored reserves (CAP-33): the anchor pays the XLM reserve for a buyer's USDC trustline,
// and for the account itself if it does not exist yet, plus the fee. A buyer with 0 XLM can
// still receive USDC. The buyer signs too: nobody gets a trustline they did not ask for.
import { Asset, BASE_FEE, Horizon, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { anchorKeypair } from "./anchor.ts";
import { HORIZON_URL, PASSPHRASE, USDC_ISSUER } from "./config.ts";

export async function sponsorTrustline(account: string): Promise<string> {
  const horizon = new Horizon.Server(HORIZON_URL);
  const anchor = anchorKeypair();
  const exists = await horizon.loadAccount(account).then((a) => a, () => null);
  if (exists?.balances.some((b) => "asset_code" in b && b.asset_code === "USDC")) throw new Error("already has a USDC trustline");
  const me = await horizon.loadAccount(anchor.publicKey());
  // the same key relays every order, so sponsoring never spends below this floor
  const xlm = Number(me.balances.find((x) => x.asset_type === "native")?.balance ?? 0);
  if (xlm < 500) throw new Error("sponsorship is paused: the anchor is keeping its XLM for relaying orders");
  // the global cap counts reserves actually sponsored on-chain, so unsubmitted requests cost nothing
  if (me.num_sponsoring >= 4000) throw new Error("sponsorship is paused: the anchor has reached its cap of sponsored entries");
  const b = new TransactionBuilder(me, { fee: String(Number(BASE_FEE) * 10), networkPassphrase: PASSPHRASE })
    .addOperation(Operation.beginSponsoringFutureReserves({ sponsoredId: account }));
  if (!exists) b.addOperation(Operation.createAccount({ destination: account, startingBalance: "0" }));
  const tx = b
    .addOperation(Operation.changeTrust({ asset: new Asset("USDC", USDC_ISSUER), source: account }))
    .addOperation(Operation.endSponsoringFutureReserves({ source: account }))
    .setTimeout(300)
    .build();
  tx.sign(anchor);
  return tx.toXDR();
}

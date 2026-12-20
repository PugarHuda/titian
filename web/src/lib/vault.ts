// Seller vaults: a Fystack MPC wallet per seller account, for USDC a seller wants out of a hot
// key between sales. Deposits are ordinary Stellar payments; a withdrawal can only ever go back to
// the seller's own account (the server fixes the destination) and waits for the approval group,
// because Fystack's anchor-key policy covers the treasury only.
import { Horizon } from "@stellar/stellar-sdk";
import { HORIZON_URL, USDC_ISSUER } from "./config.ts";
import { createWallet, depositAddress, fy, withdraw } from "./fystack.ts";
import { kv } from "./http.ts";
import { USDC_ASSET } from "./treasury.ts";

const k = (account: string) => `titian:vault:${account}`;
type Vault = { wallet: string; address: string; trustline: boolean };

export async function vaultOf(account: string): Promise<Vault | null> {
  const v = (await kv([["GET", k(account)]]))?.[0];
  return typeof v === "string" ? JSON.parse(v) : null;
}

/** Creates the seller's MPC wallet once: Friendbot funds it, Fystack's MPC signers open the USDC trustline. */
export async function openVault(account: string): Promise<Vault> {
  const have = await vaultOf(account);
  if (have?.trustline) return have;
  let v = have;
  if (!v) {
    const c = await createWallet(`Titian vault ${account.slice(0, 6)}${account.slice(-4)}`);
    for (let n = 0; n < 15; n++) {
      const s = await fy<{ status: string }>("GET", `/wallets/creation-status/${c.wallet_id}`);
      if (s.status === "success" || s.status === "completed" || s.status === "active") break;
      await new Promise((r) => setTimeout(r, 1500));
    }
    const { address } = await depositAddress(c.wallet_id, USDC_ASSET) as { address: string };
    await fetch(`https://friendbot.stellar.org?addr=${address}`);
    v = { wallet: c.wallet_id, address, trustline: false };
    await kv([["SET", k(account), JSON.stringify(v)]]);
  }
  await fy("PUT", `/wallets/${v.wallet}/asset/${USDC_ASSET}`).catch(() => {});
  v = { ...v, trustline: true };
  await kv([["SET", k(account), JSON.stringify(v)]]);
  return v;
}

export async function vaultBalance(v: Vault): Promise<string> {
  const a = await new Horizon.Server(HORIZON_URL).loadAccount(v.address).catch(() => null);
  return a?.balances.find((b) => "asset_code" in b && b.asset_code === "USDC" && b.asset_issuer === USDC_ISSUER)?.balance ?? "0";
}

/** USDC back to the seller's own account only; Fystack holds it for the approval group. */
export const withdrawVault = (account: string, v: Vault, amount: string) =>
  withdraw(v.wallet, USDC_ASSET, amount, account, `Titian vault withdrawal to its owner ${account}`);

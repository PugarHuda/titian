// Browser wallets through Stellar Wallets Kit: Freighter, xBull, Lobstr, Albedo, Hana, Rabet,
// WalletConnect and more, behind one picker. Loaded on first use, so pages that never ask for a
// wallet do not ship it.
import { PASSPHRASE } from "./config";

type Kit = typeof import("@creit.tech/stellar-wallets-kit/sdk").StellarWalletsKit;
let kit: Promise<Kit> | null = null;

function load(): Promise<Kit> {
  kit ??= (async () => {
    const [{ StellarWalletsKit }, { defaultModules }, { Networks }] = await Promise.all([
      import("@creit.tech/stellar-wallets-kit/sdk"),
      import("@creit.tech/stellar-wallets-kit/modules/utils"),
      import("@creit.tech/stellar-wallets-kit/types"),
    ]);
    StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET });
    return StellarWalletsKit;
  })();
  return kit;
}

/** Opens the wallet picker and returns the chosen account. */
export async function connectWallet(): Promise<string> {
  return (await (await load()).authModal()).address;
}

/** Signs a transaction XDR with the connected wallet. */
export async function signWith(address: string, xdr: string) {
  const r = await (await load()).signTransaction(xdr, { networkPassphrase: PASSPHRASE, address });
  return { signedTxXdr: r.signedTxXdr, signerAddress: r.signerAddress ?? address };
}

import { Keypair, contract } from "@stellar/stellar-sdk";
import { CONTRACT_ID, PASSPHRASE, RPC_URL } from "./config.ts";

// The contract spec is read from the chain, so these clients always match the deployed wasm.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Ramp = contract.Client & Record<string, (args?: any, opts?: any) => Promise<contract.AssembledTransaction<any>>>;

/** Read-only client (simulation only). */
export const readClient = () =>
  contract.Client.from({ contractId: CONTRACT_ID, rpcUrl: RPC_URL, networkPassphrase: PASSPHRASE }) as Promise<Ramp>;

/** Client that signs with a server-held key. */
export const keyClient = (secret: string) => {
  const kp = Keypair.fromSecret(secret);
  return contract.Client.from({
    contractId: CONTRACT_ID,
    rpcUrl: RPC_URL,
    networkPassphrase: PASSPHRASE,
    publicKey: kp.publicKey(),
    ...contract.basicNodeSigner(kp, PASSPHRASE),
  }) as Promise<Ramp>;
};

/** Client that signs with a browser wallet (Freighter). */
export const walletClient = (
  publicKey: string,
  signTransaction: (xdr: string, o?: { networkPassphrase?: string; address?: string }) => Promise<{ signedTxXdr: string; signerAddress?: string }>,
) =>
  contract.Client.from({ contractId: CONTRACT_ID, rpcUrl: RPC_URL, networkPassphrase: PASSPHRASE, publicKey, signTransaction }) as Promise<Ramp>;

export type Offer = {
  id: number;
  seller: string;
  currency: string;
  price_e7: bigint;
  provider: string;
  payee: string;
  available: bigint;
  locked: bigint;
};

export async function listOffers(): Promise<Offer[]> {
  const c = await readClient();
  const n = Number((await c.offer_count()).result);
  const out = await Promise.all(
    Array.from({ length: n }, async (_, id) => {
      const o = (await c.offer({ offer_id: BigInt(id) })).result;
      return { id, ...o, payee: Buffer.from(o.payee).toString("utf8") } as Offer;
    }),
  );
  return out.filter((o) => o.available > 0n);
}

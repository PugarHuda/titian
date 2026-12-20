import { Horizon, Keypair, Transaction, TransactionBuilder, contract, rpc, xdr } from "@stellar/stellar-sdk";
import { CONTRACT_ID, HORIZON_URL, PASSPHRASE, RPC_URL } from "./config.ts";

// The contract spec is read from the chain, so these clients always match the deployed wasm.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Ramp = contract.Client & Record<string, (args?: any, opts?: any) => Promise<contract.AssembledTransaction<any>>>;

// Every client sends through AssembledTransaction.prototype.send (signAndSend is an instance
// field, so it cannot be patched; send can). Two fixes live here, in the one place they all pass:
// - the SDK resolves even when the transaction FAILED on-chain; callers that only read the hash
//   would report success, so a failed status throws.
// - the anchor key is shared by every request, so a transaction built on a sequence number that
//   another request has since used is refused (txBadSeq): rebuild it on the fresh sequence, sign
//   it again with the client's own signer, and resend, up to twice.
const send = contract.AssembledTransaction.prototype.send;
contract.AssembledTransaction.prototype.send = async function (this: contract.AssembledTransaction<unknown>, watcher?: Parameters<typeof send>[0]) {
  for (let n = 0; ; n++) {
    let sent: Awaited<ReturnType<typeof send>>;
    try {
      sent = await send.call(this, watcher);
    } catch (e) {
      const sign = this.options.signTransaction;
      if (n >= 2 || typeof sign !== "function" || !badSeq(e) || !this.signed) throw e;
      await new Promise((r) => setTimeout(r, 300 + Math.random() * 700));
      const acct = await new rpc.Server(this.options.rpcUrl).getAccount(this.signed.source);
      const b = new TransactionBuilder(acct, { fee: this.signed.fee, networkPassphrase: PASSPHRASE, sorobanData: this.simulationData.transactionData });
      opsOf(this.signed).forEach((op) => b.addOperation(op));
      this.built = b.setTimeout(this.options.timeoutInSeconds ?? 300).build();
      const { signedTxXdr } = await sign(this.built.toXDR(), { networkPassphrase: PASSPHRASE });
      this.signed = TransactionBuilder.fromXDR(signedTxXdr, PASSPHRASE) as Transaction;
      continue;
    }
    if (sent.getTransactionResponse?.status === "FAILED") throw new Error("the transaction failed on-chain: please try again");
    return sent;
  }
};

const opsOf = (tx: Transaction): xdr.Operation[] => tx.tx.operations;

const badSeq = (e: unknown) => {
  const r = (e as { response?: { data?: { extras?: { result_codes?: { transaction?: string } } } } })?.response;
  return r?.data?.extras?.result_codes?.transaction === "tx_bad_seq" || /txBadSeq|tx_bad_seq/.test(String((e as Error)?.message ?? ""));
};

/** Submits a classic transaction signed by `kp`; if its sequence number was used meanwhile by
 *  another request on the same key, rebuilds it (same operations, memo and time bounds) on the
 *  fresh sequence and resubmits, up to twice. */
export async function submitFresh(kp: Keypair, tx: Transaction) {
  const h = new Horizon.Server(HORIZON_URL);
  for (let n = 0; ; n++) {
    try {
      return await h.submitTransaction(tx);
    } catch (e) {
      if (n >= 2 || !badSeq(e)) throw e;
      await new Promise((r) => setTimeout(r, 300 + Math.random() * 700));
      const b = new TransactionBuilder(await h.loadAccount(kp.publicKey()), { fee: tx.fee, networkPassphrase: PASSPHRASE, memo: tx.memo, timebounds: tx.timeBounds });
      opsOf(tx).forEach((op) => b.addOperation(op));
      if (!tx.timeBounds) b.setTimeout(60);
      tx = b.build();
      tx.sign(kp);
    }
  }
}

// The public testnet RPC sheds load with -32004 "preflight queue full; retry later". Every
// client simulates through this one method, so the retry lives here: three tries, 0.4 s then 1.2 s.
const simulate = rpc.Server.prototype.simulateTransaction;
rpc.Server.prototype.simulateTransaction = async function (this: rpc.Server, ...a: Parameters<typeof simulate>) {
  for (let n = 0; ; n++) {
    try {
      return await simulate.apply(this, a);
    } catch (e) {
      if (n >= 2 || !/queue full|-32004/.test(String((e as { message?: string })?.message ?? JSON.stringify(e)))) throw e;
      await new Promise((r) => setTimeout(r, 400 * 3 ** n));
    }
  }
};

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
  /** Price per USDC right now: the fixed price, or oracle + premium for a floating offer. */
  price_e7: bigint;
  provider: string;
  payee_hash: Buffer;
  payee_box: Buffer;
  available: bigint;
  locked: bigint;
  bond: bigint;
  min_order: bigint;
  max_order: bigint;
  gate?: string | null;
  premium_bps?: number | null;
  paused: boolean;
  expires: bigint;
  sold: bigint;
  closed: boolean;
};

/** Offers buyers can order from; with `all`, every offer that still holds anything, paused included. */
export async function listOffers(all = false): Promise<Offer[]> {
  const c = await readClient();
  const n = Number((await c.offer_count()).result);
  const out: Offer[] = await Promise.all(
    Array.from({ length: n }, async (_, id) => ({ id, ...(await c.offer({ offer_id: BigInt(id) })).result }) as Offer),
  );
  // floating offers: same formula as the contract, one oracle read per currency
  const fair = new Map<string, bigint>();
  for (const o of out) {
    if (o.premium_bps == null || o.closed) continue;
    if (!fair.has(o.currency)) fair.set(o.currency, (await c.fair_price({ currency: o.currency })).result);
    o.price_e7 = (fair.get(o.currency)! * BigInt(10_000 + o.premium_bps)) / 10_000n;
  }
  const now = BigInt(Math.floor(Date.now() / 1000));
  const open = (o: Offer) => !o.paused && !o.closed && (o.expires === 0n || now <= o.expires);
  return out.filter((o) => (all ? o.available > 0n || o.locked > 0n || o.bond > 0n : o.available > 0n && open(o)));
}

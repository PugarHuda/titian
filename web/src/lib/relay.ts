// Server-side relayer: the anchor key pays fees and is the `caller` of intents it opens.
import { Horizon } from "@stellar/stellar-sdk";
import { anchorKeypair } from "./anchor.ts";
import { HORIZON_URL, RAILS, fmtFiat } from "./config.ts";
import type { ProofArg } from "./demoAttest.ts";
import { keyClient, readClient } from "./ramp.ts";

export async function hasUsdcTrustline(account: string): Promise<boolean | "no-account"> {
  try {
    const a = await new Horizon.Server(HORIZON_URL).loadAccount(account);
    return a.balances.some((b) => "asset_code" in b && b.asset_code === "USDC");
  } catch {
    return "no-account";
  }
}

/** Open intent this anchor already holds for `recipient`, if any. */
export async function openIntent(recipient: string): Promise<number | null> {
  const r = (await (await readClient()).open_intent({ caller: anchorKeypair().publicKey(), recipient })).result;
  return r === undefined || r === null ? null : Number(r);
}

export async function reserve(recipient: string, offerId: number, amount: bigint, ref?: Buffer) {
  const c = await keyClient(process.env.ANCHOR_SECRET!);
  const tx = await c.signal_intent({ caller: anchorKeypair().publicKey(), recipient, offer_id: BigInt(offerId), amount, sep24_ref: ref });
  const sent = await tx.signAndSend();
  return { intentId: Number(sent.result), hash: sent.sendTransactionResponse?.hash };
}

export async function intentView(intentId: number) {
  const c = await readClient();
  const i = (await c.intent({ intent_id: BigInt(intentId) })).result;
  const o = (await c.offer({ offer_id: i.offer_id })).result;
  const rail = RAILS[o.provider] ?? { label: o.provider, decimals: 2, hint: "" };
  return {
    intentId,
    offerId: Number(i.offer_id),
    recipient: i.recipient as string,
    amount: i.amount.toString(),
    fiatDue: fmtFiat(i.fiat_due, rail.decimals),
    currency: o.currency as string,
    payee: Buffer.from(o.payee).toString("utf8"),
    provider: o.provider as string,
    seller: o.seller as string,
    expires: Number(i.expires),
    sep24Ref: i.sep24_ref ? Buffer.from(i.sep24_ref).toString("hex") : null,
  };
}

/** Cancels an intent (the anchor is its caller, and anyone may cancel after expiry). */
export async function cancel(intentId: number) {
  const c = await keyClient(process.env.ANCHOR_SECRET!);
  await (await c.cancel_intent({ intent_id: BigInt(intentId) })).signAndSend();
}

export async function fulfill(intentId: number, proof: ProofArg) {
  const c = await keyClient(process.env.ANCHOR_SECRET!);
  const tx = await c.fulfill({ intent_id: BigInt(intentId), p: proof });
  const sent = await tx.signAndSend();
  return sent.sendTransactionResponse?.hash;
}

/** Contract error code from a failed simulation/submission, as a readable message. */
export function contractError(e: unknown): string {
  const m = String((e as Error)?.message ?? e);
  const code = m.match(/Error\(Contract, #(\d+)\)/)?.[1];
  const names: Record<string, string> = {
    "1": "not found", "2": "bad amount", "3": "price outside the oracle band", "4": "no oracle price for this currency",
    "5": "unknown payment rail", "6": "not enough liquidity in this offer", "7": "intent expired", "10": "claim identifier mismatch",
    "11": "proof not signed by a trusted attestor", "12": "proof is from a different payment provider", "13": "proof was made for another intent",
    "14": "payment went to the wrong recipient", "15": "payment was in the wrong currency", "16": "payment amount too low",
    "17": "payment is older than the intent", "18": "this payment was already used", "19": "proof is missing a required field", "20": "SEP-24 reference already used", "21": "this address already has an open order: finish or wait for it to expire",
  };
  return code ? `contract rejected: ${names[code] ?? `error #${code}`}` : m.slice(0, 300);
}

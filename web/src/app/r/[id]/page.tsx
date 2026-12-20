// Remittance tracker, for the sender and the family. /r/12 follows order #12 (the EUR leg);
// /r/o5 follows cash-out offer #5 (the BRL leg) directly. Read straight from the contract.
import { readClient } from "@/lib/ramp";
import { RefundButton } from "@/components/RefundButton";

type Leg = { done: boolean; label: string; detail: string };

export default async function Track({ params }: PageProps<"/r/[id]">) {
  const { id } = await params;
  const m = /^(o?)(\d{1,9})$/.exec(id);
  const c = await readClient();
  let offerId: bigint | null = null;
  if (m?.[1] === "o") offerId = BigInt(m[2]);
  else if (m) offerId = (await c.onward_offer({ intent_id: BigInt(m[2]) })).result ?? null;
  const o = offerId === null ? null : await c.offer({ offer_id: offerId }).then((r) => r.result, () => null);
  if (!o) {
    return (
      <div className="page">
        <section className="panel centered">
          <h1>Nothing to track yet</h1>
          <p className="sub">This is not a remittance, or its first payment has not been proven yet. Once it is, the money shows up here.</p>
        </section>
      </div>
    );
  }
  const n = (x: bigint) => Number(x) / 1e7;
  const price = o.premium_bps == null ? n(o.price_e7) : n((await c.offer_price({ offer_id: offerId })).result);
  // eslint-disable-next-line react-hooks/purity -- a server component rendered per request: now is the request time
  const now = Math.floor(Date.now() / 1000);
  // a remittance leg expires and refunds its sender; a wallet's cash-out (SEP-6/24) offer never expires
  const remit = o.expires !== 0n;
  const expired = remit && now > Number(o.expires);
  const who = remit ? "the recipient" : "your account";
  const total = n(o.sold) + n(o.available) + n(o.locked);
  const status = o.closed
    ? o.sold > 0n ? `Paid out ${n(o.sold)} USDC; the rest went back to the ${remit ? "sender" : "seller"}.` : remit ? "Refunded: nobody bought it in time, so the USDC went back to the sender." : "Withdrawn: the USDC went back to the seller."
    : o.available === 0n && o.locked === 0n ? "Paid out in full."
    : o.locked > 0n ? `A buyer is paying ${who} now (${n(o.locked)} USDC reserved).`
    : expired ? "Nobody bought it in time. Anyone can refund it to the sender now."
    : `Waiting for a ${o.currency} buyer. ${remit ? "The recipient gets" : "You get"} about ${(n(o.available) * price).toFixed(2)} ${o.currency}.`;
  const legs: Leg[] = [
    { done: true, label: remit ? "Sender paid, proven on-chain" : "Your USDC is locked in the contract", detail: `${total.toFixed(2)} USDC became a ${o.currency} cash-out offer` },
    { done: o.locked > 0n || o.sold > 0n, label: `A ${o.currency} buyer reserved it`, detail: o.premium_bps == null ? `at ${price.toFixed(4)} ${o.currency} per USDC` : `at the oracle rate, now ${price.toFixed(4)}` },
    { done: o.sold > 0n, label: `The buyer paid ${who} and proved it`, detail: o.sold > 0n ? `${n(o.sold)} USDC worth, about ${(n(o.sold) * price).toFixed(2)} ${o.currency}` : `${who}, matched by hash` },
  ];
  return (
    <div className="page">
      <div className="page-head">
        <p className="eyebrow-plain">{remit ? "Remittance" : "Cash-out"}, offer #{String(offerId)}</p>
        <h1>{status}</h1>
      </div>
      <section className="panel">
        <ol className="track">
          {legs.map((l) => (
            <li key={l.label} className={l.done ? "done" : ""}>
              <b>{l.label}</b>
              <span>{l.detail}</span>
            </li>
          ))}
        </ol>
        {remit && <p className="note">
          Refundable to the sender from {new Date(Number(o.expires) * 1000).toUTCString()} if no buyer has paid by then. The recipient&apos;s
          account is not stored on-chain in the clear: the order holds its hash, which the contract matches against the buyer&apos;s proof.
        </p>}
        {expired && !o.closed && o.locked === 0n && <RefundButton offerId={Number(offerId)} />}
      </section>
    </div>
  );
}

// Request-time page (reads the URL).
export const instant = false;

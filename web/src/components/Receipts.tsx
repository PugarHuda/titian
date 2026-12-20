"use client";

import { useEffect, useState } from "react";
import { ANCHOR_ACCOUNT, EXPERT } from "@/lib/config";

type Ev = { kind: string; intentId: number; tx: string; at: string; recipient: string | null; amount: number | null; by: string | null; toBuyer: boolean | null };
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** One line per event, in plain words. `by` is the payment id for releases. */
function describe(e: Ev): string {
  switch (e.kind) {
    case "intent_fulfilled":
      if (e.by === "seller") return `released by the seller: ${e.amount} USDC to ${short(e.recipient!)}`;
      if (e.by === "panel") return `released by panel ruling: ${e.amount} USDC to ${short(e.recipient!)}`;
      return `released against a bank proof (payment ${e.by!.slice(0, 10)}…): ${e.amount} USDC to ${short(e.recipient!)}`;
    case "bond_slashed":
      return `seller ${short(e.by!)} lost ${e.amount} USDC of bond to the buyer`;
    case "vote_cast":
      return `panel member ${short(e.by!)} voted to ${e.toBuyer ? "pay the buyer" : "return to the seller"}`;
    case "intent_disputed":
      return e.by === ANCHOR_ACCOUNT ? "frozen by the buyer (sent through the anchor's relayer)" : `frozen by ${short(e.by!)}`;
    case "ruled":
      return `panel ruled to ${e.toBuyer ? "pay the buyer" : "return to the seller"}: open to appeal for 24 hours`;
    case "appealed":
      return `appealed by ${short(e.by!)} with a ${e.amount} USDC bond: a new panel rules`;
    default:
      return e.kind;
  }
}

export function Receipts() {
  const [list, setList] = useState<Ev[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    fetch("/api/receipts").then((r) => r.json()).then((j) => setList(j.events ?? [])).catch(() => setErr("Could not read the contract events."));
  }, []);
  return (
    <section className="panel">
      {list === null && !err && <p className="sub">Reading events from Stellar…</p>}
      {list?.length === 0 && <p className="sub">Nothing settled in the last week.</p>}
      {err && <p className="err">{err}</p>}
      {list?.map((e) => (
        <div key={`${e.tx}${e.kind}${e.intentId}`} className="order">
          <div className="top-line">
            <span>Order #{e.intentId}: {describe(e)}</span>
            <a className="tag" href={`${EXPERT}/tx/${e.tx}`} target="_blank" rel="noreferrer">tx {e.tx.slice(0, 8)}</a>
          </div>
          <span style={{ fontSize: "0.78rem", color: "#9ba19f" }}>{new Date(e.at).toUTCString()}</span>
        </div>
      ))}
    </section>
  );
}

"use client";

import { useState } from "react";
import { EXPERT } from "@/lib/config";

/** Refunds an expired remittance to its sender. The contract lets anyone do it; the anchor pays the fee. */
export function RefundButton({ offerId }: { offerId: number }) {
  const [state, setState] = useState<{ busy?: boolean; hash?: string; err?: string }>({});
  async function refund() {
    setState({ busy: true });
    const r = await fetch("/api/refund", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ offerId }) }).then((x) => x.json());
    setState(r.error ? { err: r.error } : { hash: r.hash });
  }
  if (state.hash) return <p className="okmsg">Refunded to the sender. <a href={`${EXPERT}/tx/${state.hash}`} target="_blank" rel="noreferrer">View transaction</a></p>;
  return (
    <>
      <button className="btn light wide mt" disabled={state.busy} onClick={refund}>{state.busy ? "Refunding…" : "Refund it to the sender"}</button>
      {state.err && <p className="err" role="alert">{state.err}</p>}
    </>
  );
}

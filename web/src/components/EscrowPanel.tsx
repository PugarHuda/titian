"use client";
// Large orders: the seller locks USDC in a Trustless Work escrow; a bank-transfer proof checked
// by the Titian contract is what lets the anchor release it.
import { useState } from "react";
import { EXPERT } from "@/lib/config";

const VIEWER = "https://viewer.trustlesswork.com";

type Opened = { escrow: string; seller: string; fiatDue: string; currency: string; payee: string; txs: Record<string, string> };
type Released = { proveTx?: string; statusTx: string; approveTx: string; releaseTx: string };

export function EscrowPanel({ token }: { token: string }) {
  const [usdc, setUsdc] = useState(5);
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [opened, setOpened] = useState<Opened | null>(null);
  const [done, setDone] = useState<Released | null>(null);

  async function post(body: object) {
    const r = await fetch("/api/escrow", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token, ...body }), signal: AbortSignal.timeout(150_000) })
      .catch((e: Error) => { throw new Error(e.name === "TimeoutError" ? "Trustless Work did not answer in time: try again in a minute" : e.message); });
    const j = await r.json().catch(() => ({ error: "no response" }));
    if (!r.ok) throw new Error(j.error ?? "failed");
    return j;
  }
  async function step(name: string, f: () => Promise<void>) {
    setBusy(name);
    setErr("");
    try { await f(); } catch (e) { setErr((e as Error).message); }
    setBusy("");
  }
  const tx = (h?: string, label = "tx") => h && <a href={`${EXPERT}/tx/${h}`} target="_blank" rel="noreferrer">{label}</a>;

  return (
    <details className="tamper escrow">
      <summary>Or have the seller lock it in a Trustless Work escrow (testnet: up to 10 USDC)</summary>
      <p className="note">
        For orders above an offer&apos;s limit, the seller funds a Trustless Work escrow with you as receiver. Titian&apos;s
        anchor is its approver and release signer, and it can approve only after the Titian contract has checked your bank
        transfer on-chain. Disputes go to the Titian arbiter. Testnet: up to 10 USDC, demo bank.
      </p>
      {!opened && (
        <div className="row">
          <input type="number" min={1} max={10} value={usdc} onChange={(e) => setUsdc(Number(e.target.value))} aria-label="USDC in escrow" />
          <button type="button" className="btn ghost plain" disabled={!!busy} onClick={() => step("open", async () => setOpened(await post({ action: "open", usdc })))}>
            {busy === "open" ? "Seller is deploying and funding…" : `Open a ${usdc} USDC escrow`}
          </button>
        </div>
      )}
      {opened && (
        <ol className="escrow-log">
          <li>
            Escrow <a href={`${VIEWER}/${opened.escrow}`} target="_blank" rel="noreferrer">{opened.escrow.slice(0, 6)}…{opened.escrow.slice(-4)}</a> funded by
            the seller ({tx(opened.txs.deployTx, "deploy")}, {tx(opened.txs.fundTx, "fund")}); terms registered on Titian ({tx(opened.txs.registerTx, "tx")}).
          </li>
          <li>Send <b>{opened.fiatDue} {opened.currency}</b> to <code>{opened.payee}</code> (<a href={`/escrow/${opened.escrow}?seller=${opened.seller}`} target="_blank" rel="noreferrer">escrow page</a>).</li>
          {!done && (
            <li>
              <button type="button" className="btn light plain" disabled={!!busy} onClick={() => step("prove", async () => setDone(await post({ action: "prove", escrow: opened.escrow })))}>
                {busy === "prove" ? "Proving on Titian, then releasing…" : "I sent it: prove it and release"}
              </button>
            </li>
          )}
          {done && (
            <li>
              Titian checked the transfer ({tx(done.proveTx, "proof")}), then the anchor marked, approved and released the escrow
              ({tx(done.statusTx, "milestone")}, {tx(done.approveTx, "approve")}, {tx(done.releaseTx, "release")}).
            </li>
          )}
        </ol>
      )}
      {err && <p className="err" role="alert">{err}</p>}
    </details>
  );
}

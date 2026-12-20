"use client";
// Seller side of lib/med.ts: report a bank transfer that was reversed after the USDC was released.
import { useState } from "react";
import { connectWallet, signIn, signWith } from "@/lib/wallet";

export function MedReport() {
  const [id, setId] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function send() {
    setBusy(true); setMsg(null);
    try {
      const a = await connectWallet();
      const jwt = await signIn(a, async (xdr) => (await signWith(a, xdr)).signedTxXdr);
      const r = await fetch("/api/med", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${jwt}` }, body: JSON.stringify({ intentId: Number(id), note }) }).then((x) => x.json());
      if (r.error) throw new Error(r.error);
      setMsg({ ok: true, text: `Reported. Order #${r.intentId}'s buyer cannot reserve through this anchor for 30 days; the report is public at /api/med?buyer=${r.buyer}.` });
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="panel mt" style={{ maxWidth: 640 }}>
      <h2>Your transfer was reversed after the release?</h2>
      <p className="note">
        Like Brazil&apos;s Pix MED: within 72 hours of the release, the seller of an order can report a bank transfer that
        was clawed back. The contract already paid out, so nothing moves; the report is public, names you, and keeps that
        buyer from reserving through this anchor for 30 days.
      </p>
      <div className="field">
        <label htmlFor="med-id">Order number</label>
        <input id="med-id" inputMode="numeric" value={id} onChange={(e) => setId(e.target.value.replace(/\D/g, ""))} />
      </div>
      <div className="field">
        <label htmlFor="med-note">What happened (public)</label>
        <input id="med-note" value={note} maxLength={280} onChange={(e) => setNote(e.target.value)} placeholder="Bank reversed the transfer on …" />
      </div>
      <button type="button" className="btn light mt" disabled={busy || !id} onClick={send}>{busy ? "Signing in…" : "Sign in as the seller and report"}</button>
      {msg && <p className={msg.ok ? "okmsg" : "err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </section>
  );
}

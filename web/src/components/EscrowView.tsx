"use client";
// Buyer's view of one Trustless Work escrow: its terms, then sign in and prove the transfer.
import { useEffect, useState } from "react";
import { EXPERT } from "@/lib/config";
import { useNow } from "@/lib/useNow";
import { connectWallet, signIn, signWith } from "@/lib/wallet";

type View = {
  title: string; terms: string; payee: string | null; usdc: number; balance: number; receiver: string;
  released: boolean; disputed: boolean; refundableAt: number | null; rail: string | null; check: { asset: boolean; roles: boolean; registered: boolean; payee: boolean; amount: boolean; funded: boolean }; titian: { fiatDue: string; currency: string; paid: string | null } | null;
};
type Released = { proveTx?: string; statusTx: string; approveTx: string; releaseTx: string };

export function EscrowView({ escrow, seller }: { escrow: string; seller: string }) {
  const now = useNow();
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState("");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState("");
  const [done, setDone] = useState<Released | null>(null);

  const load = () => fetch(`/api/escrow?escrow=${escrow}&seller=${seller}`).then((r) => r.json()).then((j) => (j.error ? setErr(j.error) : setV(j)));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  async function step(name: string, f: () => Promise<void>) {
    setBusy(name); setErr("");
    try { await f(); } catch (e) { setErr((e as Error).message); }
    setBusy("");
  }
  const connect = () => step("connect", async () => {
    const a = await connectWallet();
    setToken(await signIn(a, async (x) => (await signWith(a, x)).signedTxXdr));
  });
  const prove = () => step("prove", async () => {
    const r = await fetch("/api/escrow", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "prove", escrow, seller, token }) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.error);
    setDone(j);
    load();
  });
  const tx = (h?: string, label = "tx") => h && <a href={`${EXPERT}/tx/${h}`} target="_blank" rel="noreferrer">{label}</a>;

  if (!v) return <section className="panel">{err ? <p className="err" role="alert">{err}</p> : <p>Reading the escrow…</p>}</section>;
  return (
    <section className="panel escrow-view">
      <h2>{v.title}</h2>
      <dl className="kv">
        <dt>In escrow</dt><dd>{v.balance} of {v.usdc} USDC{v.released && ", released"}{v.disputed && ", in dispute"}</dd>
        <dt>Receiver</dt><dd><code>{v.receiver}</code></dd>
        <dt>Pay</dt><dd>{v.titian ? <b>{v.titian.fiatDue} {v.titian.currency}</b> : "terms not registered on Titian yet"} to <code>{v.payee}</code></dd>
        <dt>On Titian</dt><dd>{v.titian?.paid ? `transfer proven (payment ${v.titian.paid})` : "waiting for a proven transfer"}</dd>
      </dl>
      {(() => {
        const rows: [boolean, string][] = [
          [v.check.asset, "the asset is Circle USDC"],
          [v.check.roles, "Titian approves and releases it, the Titian arbiter resolves disputes, fee 0.25% at most"],
          [v.check.registered, "terms registered on the Titian contract"],
          [v.check.payee, "payee on Trustless Work matches the hash Titian checks"],
          [v.check.amount, "amount and currency match what Titian checks"],
          [v.check.funded, v.released ? "escrow was funded in full and has paid out" : "escrow funded in full"],
        ];
        const ok = rows.every(([x]) => x);
        return (
          <div className={ok ? "checks" : "checks bad"} role={ok ? undefined : "alert"}>
            {!ok && !v.released && <p><b>Do not pay this escrow.</b> What it says and what Titian will check differ, so an honest transfer could fail its proof.</p>}
            {/* the seller may take an unpaid escrow back at refundableAt: a transfer must be proven before then */}
            {ok && !v.released && !v.titian?.paid && v.refundableAt && (
              v.refundableAt - now < 2 * 3600
                ? <p><b>Do not pay this escrow now.</b> The seller can take it back {now > v.refundableAt ? "already" : `at ${new Date(v.refundableAt * 1000).toLocaleString()}`}, which leaves too little time to pay and prove the transfer. Ask the seller for a new one.</p>
                : <p className="note">Pay and prove the transfer before {new Date(v.refundableAt * 1000).toLocaleString()}. After that the seller can take an unpaid escrow back.</p>
            )}
            <ul>{rows.map(([x, t]) => <li key={t} className={x ? "yes" : "no"}>{t}</li>)}</ul>
          </div>
        );
      })()}
      <p className="note">
        <a href={`https://viewer.trustlesswork.com/${escrow}`} target="_blank" rel="noreferrer">See it on the Trustless Work viewer</a>
        {" · "}<a href={`${EXPERT}/contract/${escrow}`} target="_blank" rel="noreferrer">escrow contract</a>
      </p>
      {!v.released && v.rail === "demo" && Object.values(v.check).every(Boolean) && !token && <button type="button" className="btn light" disabled={!!busy} onClick={connect}>{busy ? "Signing in…" : "Sign in as the receiver"}</button>}
      {!v.released && v.rail === "demo" && Object.values(v.check).every(Boolean) && token && (
        <button type="button" className="btn light" disabled={!!busy} onClick={prove}>
          {busy ? "Proving on Titian, then releasing…" : "I sent it: prove it (demo bank) and release"}
        </button>
      )}
      {!v.released && v.rail && v.rail !== "demo" && Object.values(v.check).every(Boolean) && (
        <button type="button" className="btn light" disabled={!!busy} onClick={() => step("reclaim", async () => {
          const r = await fetch("/api/reclaim/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ escrow, seller }) });
          const j = await r.json();
          if (!r.ok) throw new Error(j.error);
          // the proof comes back through Reclaim's callback, which settles and releases the escrow
          window.open(j.requestUrl, "_blank");
          const t = setInterval(() => load(), 10000); setTimeout(() => clearInterval(t), 600000);
        })}>
          Prove my {v.rail} transfer with Reclaim
        </button>
      )}
      {done && (
        <p className="ok" role="status">
          Titian checked the transfer ({tx(done.proveTx, "proof")}), then the anchor marked, approved and released the escrow
          ({tx(done.statusTx, "milestone")}, {tx(done.approveTx, "approve")}, {tx(done.releaseTx, "release")}).
        </p>
      )}
      {!v.released && !v.disputed && !v.titian?.paid && v.refundableAt && now > v.refundableAt && !token && (
        <button type="button" className="btn ghost mt" disabled={!!busy} onClick={connect}>Seller: sign in to reclaim an unpaid escrow</button>
      )}
      {!v.released && !v.titian?.paid && v.refundableAt && now > v.refundableAt && token && (
        <button type="button" className="btn ghost mt" disabled={!!busy} onClick={() => step("refund", async () => {
          const r = await fetch("/api/escrow", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "refund", escrow, seller, token }) });
          const j = await r.json();
          if (!r.ok) throw new Error(j.error);
          load();
        })}>
          {busy === "refund" ? "Refunding…" : "Unpaid for 24 hours: refund it to the seller"}
        </button>
      )}
      {v.disputed && !v.released && <p className="note">Frozen for a refund. No key decides it: the Titian contract is the dispute resolver, and its rule sends the escrow to the buyer if a transfer is proven on Titian, otherwise back to the seller.</p>}
      {err && <p className="err" role="alert">{err}</p>}
    </section>
  );
}

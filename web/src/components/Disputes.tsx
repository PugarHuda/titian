"use client";

import { useEffect, useState } from "react";
import { EXPERT, PASSPHRASE } from "@/lib/config";
import { walletClient } from "@/lib/ramp";

type Order = { intentId: number; recipient: string; caller: string; seller: string; amount: string; fiatDue: string; currency: string; rail: string; created: number; expires: number };
type Detail = { evidence: { by: string; note: string; at: number }[]; votes: { buyer: string[]; seller: string[] } };
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function Disputes() {
  const [list, setList] = useState<Order[] | null>(null);
  const [details, setDetails] = useState<Record<number, Detail>>({});
  const [panel, setPanel] = useState<{ arbiters: string[]; k: number; bondBps: number }>({ arbiters: [], k: 1, bondBps: 0 });
  const [addr, setAddr] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string; hash?: string } | null>(null);

  const load = async () => {
    const [d, o] = await Promise.all([fetch("/api/intents?disputed=1").then((r) => r.json()), fetch("/api/offers").then((r) => r.json())]);
    const orders: Order[] = d.intents ?? [];
    setList(orders);
    setPanel({ arbiters: o.arbiters ?? [], k: o.arbiterK ?? 1, bondBps: o.bondBps ?? 0 });
    const ds = await Promise.all(orders.map((x) => fetch(`/api/evidence?intent=${x.intentId}`).then((r) => r.json())));
    setDetails(Object.fromEntries(orders.map((x, k) => [x.intentId, ds[k]])));
  };
  useEffect(() => { load(); }, []);

  async function connect() {
    const r = await (await import("@stellar/freighter-api")).requestAccess();
    if (r.error) return setMsg({ ok: false, text: `Freighter: ${r.error}` });
    setAddr(r.address);
  }

  async function vote(o: Order, toBuyer: boolean) {
    setBusy(`${o.intentId}${toBuyer}`); setMsg(null);
    try {
      const f = await import("@stellar/freighter-api");
      const c = await walletClient(addr, async (xdr) => {
        const s = await f.signTransaction(xdr, { networkPassphrase: PASSPHRASE, address: addr });
        if (s.error) throw new Error(String(s.error));
        return { signedTxXdr: s.signedTxXdr, signerAddress: s.signerAddress };
      });
      const sent = await (await c.vote({ arbiter: addr, intent_id: BigInt(o.intentId), to_buyer: toBuyer })).signAndSend();
      setMsg({ ok: true, text: `Your vote on order #${o.intentId} is recorded: ${toBuyer ? "pay the buyer" : "return to the seller"}.`, hash: sent.sendTransactionResponse?.hash });
      load();
    } catch (e) { setMsg({ ok: false, text: String((e as Error).message).slice(0, 240) }); }
    setBusy("");
  }

  const member = addr && panel.arbiters.includes(addr);
  const who = (o: Order, a: string) => (a === o.seller ? "Seller" : a === o.recipient || a === o.caller ? "Buyer" : short(a));
  return (
    <div className="two">
      <section className="panel">
        <h2>Frozen orders</h2>
        {list === null && <p className="sub">Loading from the contract…</p>}
        {list?.length === 0 && <p className="sub">No order is in dispute right now.</p>}
        {list?.map((o) => {
          const d = details[o.intentId];
          const voted = d && addr && (d.votes.buyer.includes(addr) || d.votes.seller.includes(addr));
          return (
            <div key={o.intentId} className="order">
              <div className="top-line">
                <span>#{o.intentId}: {o.fiatDue} {o.currency} for {Number(o.amount) / 1e7} USDC</span>
                <span className="tag hot">{o.rail}</span>
              </div>
              <span style={{ fontSize: "0.8rem", color: "#9ba19f" }}>
                Buyer {short(o.recipient)}, seller {short(o.seller)}, opened {new Date(o.created * 1000).toUTCString()}
              </span>
              {d && (
                <>
                  <span style={{ fontSize: "0.82rem" }}>
                    Votes: {d.votes.buyer.length} pay the buyer, {d.votes.seller.length} return to the seller ({panel.k} of {panel.arbiters.length} decide)
                  </span>
                  {d.evidence.map((x, k) => (
                    <p key={k} className="note-item"><b>{who(o, x.by)}:</b> {x.note}</p>
                  ))}
                  {d.evidence.length === 0 && <span style={{ fontSize: "0.8rem", color: "#9ba19f" }}>No notes yet.</span>}
                </>
              )}
              {member && !voted && (
                <div className="actions">
                  <button className="btn light" disabled={!!busy} onClick={() => vote(o, true)}>Vote: pay the buyer</button>
                  <button className="btn ghost" disabled={!!busy} onClick={() => vote(o, false)}>Vote: return to the seller</button>
                </div>
              )}
              {member && voted && <span style={{ fontSize: "0.8rem" }}>You voted on this order.</span>}
            </div>
          );
        })}
        {msg && (
          <p className={msg.ok ? "okmsg" : "err"} role="status">
            {msg.text} {msg.hash && <a href={`${EXPERT}/tx/${msg.hash}`} target="_blank" rel="noreferrer">View transaction</a>}
          </p>
        )}
      </section>
      <section className="panel light">
        <h2>How a dispute is decided</h2>
        <ol className="steps-list">
          <li>The buyer or the seller freezes the order before it expires.</li>
          <li>Both add notes on-chain: the time they paid, a bank reference, a receipt&apos;s sha256.</li>
          <li>
            A panel of {panel.arbiters.length || "…"} votes. {panel.k} matching votes execute: pay the buyer, or return the USDC to the seller. Nothing else is possible.
          </li>
          <li>Ruling for the buyer moves 10% of the order from the seller&apos;s bond ({panel.bondBps / 100}% of each offer) to the buyer.</li>
          <li>If the panel has not ruled 7 days after the order expired, anyone can return it to the seller. A valid proof settles it at any time.</li>
        </ol>
        <p className="sub mt">
          Panel: {panel.arbiters.map((a) => <code key={a} style={{ marginRight: 6 }}>{short(a)}</code>)}
          <br />
          {addr ? (member ? "You are a panel member." : "This wallet is not on the panel.") : (
            <button type="button" className="linkish" style={{ color: "inherit" }} onClick={connect}>Sign in as a panel member</button>
          )}
        </p>
      </section>
    </div>
  );
}

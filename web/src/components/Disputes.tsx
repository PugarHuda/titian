"use client";

import { useEffect, useState } from "react";
import { EXPERT, PASSPHRASE } from "@/lib/config";
import { walletClient } from "@/lib/ramp";

type Order = { intentId: number; recipient: string; seller: string; amount: string; fiatDue: string; currency: string; rail: string; created: number };
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function Disputes() {
  const [list, setList] = useState<Order[] | null>(null);
  const [arbiter, setArbiter] = useState("");
  const [addr, setAddr] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string; hash?: string } | null>(null);

  const load = () =>
    Promise.all([fetch("/api/intents?disputed=1").then((r) => r.json()), fetch("/api/offers").then((r) => r.json())]).then(([d, o]) => {
      setList(d.intents ?? []);
      setArbiter(o.arbiter ?? "");
    });
  useEffect(() => { load(); }, []);

  async function connect() {
    const r = await (await import("@stellar/freighter-api")).requestAccess();
    if (r.error) return setMsg({ ok: false, text: `Freighter: ${r.error}` });
    setAddr(r.address);
  }

  async function resolve(o: Order, toBuyer: boolean) {
    setBusy(`${o.intentId}${toBuyer}`); setMsg(null);
    try {
      const f = await import("@stellar/freighter-api");
      const c = await walletClient(addr, async (xdr) => {
        const s = await f.signTransaction(xdr, { networkPassphrase: PASSPHRASE, address: addr });
        if (s.error) throw new Error(String(s.error));
        return { signedTxXdr: s.signedTxXdr, signerAddress: s.signerAddress };
      });
      const sent = await (await c.resolve({ intent_id: BigInt(o.intentId), to_buyer: toBuyer })).signAndSend();
      setMsg({ ok: true, text: `Order #${o.intentId} sent ${toBuyer ? "to the buyer" : "back to the seller"}.`, hash: sent.sendTransactionResponse?.hash });
      load();
    } catch (e) { setMsg({ ok: false, text: String((e as Error).message).slice(0, 240) }); }
    setBusy("");
  }

  const isArbiter = addr && addr === arbiter;
  return (
    <div className="two">
      <section className="panel">
        <h2>Frozen orders</h2>
        {list === null && <p className="sub">Loading from the contract…</p>}
        {list?.length === 0 && <p className="sub">No order is in dispute right now.</p>}
        {list?.map((o) => (
          <div key={o.intentId} className="order">
            <div className="top-line">
              <span>#{o.intentId}: {o.fiatDue} {o.currency} for {Number(o.amount) / 1e7} USDC</span>
              <span className="tag hot">{o.rail}</span>
            </div>
            <span style={{ fontSize: "0.8rem", color: "#9ba19f" }}>
              Buyer {short(o.recipient)}, seller {short(o.seller)}, opened {new Date(o.created * 1000).toUTCString()}
            </span>
            {isArbiter && (
              <div className="actions">
                <button className="btn light" disabled={!!busy} onClick={() => resolve(o, true)}>Pay the buyer</button>
                <button className="btn ghost" disabled={!!busy} onClick={() => resolve(o, false)}>Return to the seller</button>
              </div>
            )}
          </div>
        ))}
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
          <li>Both send their evidence to the arbiter: bank statements, the payment app&apos;s receipt.</li>
          <li>The arbiter signs one of two calls: pay the buyer, or return the USDC to the seller.</li>
        </ol>
        <p className="sub mt">
          Arbiter on this deployment: <code>{arbiter ? short(arbiter) : "…"}</code>.{" "}
          {addr ? (isArbiter ? "You are signed in as the arbiter." : "This wallet is not the arbiter.") : (
            <button type="button" className="linkish" style={{ color: "inherit" }} onClick={connect}>Sign in as the arbiter</button>
          )}
        </p>
      </section>
    </div>
  );
}

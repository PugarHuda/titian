"use client";

import { useEffect, useState } from "react";
import { CONTRACT_ID, EXPERT } from "@/lib/config";
import { voteCommitment, walletClient } from "@/lib/ramp";
import { connectWallet, signWith } from "@/lib/wallet";

type Order = { intentId: number; recipient: string; caller: string; seller: string; amount: string; fiatDue: string; currency: string; rail: string; created: number; expires: number };
type Ruling = { toBuyer: boolean; at: number; appellant: string | null; bond: number };
type Detail = { evidence: { by: string; note: string; at: number }[]; votes: { buyer: string[]; seller: string[] }; panel: string[]; ruling: Ruling | null };
const APPEAL_WINDOW = 86_400;
const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

export function Disputes() {
  const [list, setList] = useState<Order[] | null>(null);
  const [details, setDetails] = useState<Record<number, Detail>>({});
  const [panel, setPanel] = useState<{ arbiters: string[]; k: number; bondBps: number; pool: string[]; stake: number }>({ arbiters: [], k: 1, bondBps: 0, pool: [], stake: 0 });
  const [addr, setAddr] = useState("");
  const [busy, setBusy] = useState("");
  // set on each load, not during render, so the page can prerender
  const [now, setNow] = useState(0);
  const [msg, setMsg] = useState<{ ok: boolean; text: string; hash?: string } | null>(null);

  const load = async () => {
    const [d, o] = await Promise.all([fetch("/api/intents?disputed=1").then((r) => r.json()), fetch("/api/offers").then((r) => r.json())]);
    const orders: Order[] = d.intents ?? [];
    setNow(Math.floor(Date.now() / 1000));
    setList(orders);
    setPanel({ arbiters: o.arbiters ?? [], k: o.arbiterK ?? 1, bondBps: o.bondBps ?? 0, pool: o.pool ?? [], stake: o.jurorStake ?? 0 });
    const ds = await Promise.all(orders.map((x) => fetch(`/api/evidence?intent=${x.intentId}`).then((r) => r.json())));
    setDetails(Object.fromEntries(orders.map((x, k) => [x.intentId, ds[k]])));
  };
  // RPC nodes can lag a ledger behind a fresh note or vote: refresh while the page is open
  useEffect(() => { const first = setTimeout(load, 0); const t = setInterval(load, 15000); return () => { clearTimeout(first); clearInterval(t); }; }, []);

  async function connect() {
    try {
      setAddr(await connectWallet());
    } catch (e) { setMsg({ ok: false, text: `Wallet: ${(e as Error).message ?? e}` }); }
  }

  async function pool(join: boolean) {
    setBusy(join ? "join" : "leave"); setMsg(null);
    try {
      const c = await walletClient(addr, (xdr) => signWith(addr, xdr));
      const tx = join ? await c.join_panel({ who: addr, stake: BigInt(Math.round(panel.stake * 1e7)) }) : await c.leave_panel({ who: addr });
      const sent = await tx.signAndSend();
      setMsg({ ok: true, text: join ? `You staked ${panel.stake} USDC and joined the juror pool.` : "You left the pool; your stake is back in your wallet.", hash: sent.sendTransactionResponse?.hash });
      load();
    } catch (e) { setMsg({ ok: false, text: String((e as Error).message).slice(0, 240) }); }
    setBusy("");
  }

  // Commit-reveal: the vote is sealed first (only its hash goes on-chain) and shown once every
  // panel member has sealed one, or 12 hours after the first seal. The vote and salt stay in
  // this browser until the reveal: lose them and the juror cannot reveal.
  const sealKey = (o: Order) => `titian:seal:${CONTRACT_ID}:${o.intentId}:${addr}`;
  const sealed = (o: Order): { toBuyer: boolean; salt: string } | null => {
    try { return JSON.parse(localStorage.getItem(sealKey(o)) ?? "null"); } catch { return null; }
  };
  async function vote(o: Order, toBuyer: boolean) {
    setBusy(`${o.intentId}${toBuyer}`); setMsg(null);
    try {
      const salt = Buffer.from(crypto.getRandomValues(new Uint8Array(32)));
      const c = await walletClient(addr, (xdr) => signWith(addr, xdr));
      const sent = await (await c.commit_vote({ arbiter: addr, intent_id: BigInt(o.intentId), commitment: voteCommitment(addr, BigInt(o.intentId), toBuyer, salt) })).signAndSend();
      localStorage.setItem(sealKey(o), JSON.stringify({ toBuyer, salt: salt.toString("hex") }));
      setMsg({ ok: true, text: `Your vote on order #${o.intentId} is sealed (${toBuyer ? "pay the buyer" : "return to the seller"}). Come back to reveal it once the whole panel has sealed, or 12 hours after the first seal; keep this browser, it holds your salt.`, hash: sent.sendTransactionResponse?.hash });
      load();
    } catch (e) { setMsg({ ok: false, text: String((e as Error).message).slice(0, 240) }); }
    setBusy("");
  }
  async function reveal(o: Order) {
    const s = sealed(o);
    if (!s) return;
    setBusy(`reveal${o.intentId}`); setMsg(null);
    try {
      const c = await walletClient(addr, (xdr) => signWith(addr, xdr));
      const sent = await (await c.reveal_vote({ arbiter: addr, intent_id: BigInt(o.intentId), to_buyer: s.toBuyer, salt: Buffer.from(s.salt, "hex") })).signAndSend();
      localStorage.removeItem(sealKey(o));
      setMsg({ ok: true, text: `Revealed: ${s.toBuyer ? "pay the buyer" : "return to the seller"} on order #${o.intentId}.`, hash: sent.sendTransactionResponse?.hash });
      load();
    } catch (e) {
      const m = String((e as Error).message);
      setMsg({ ok: false, text: /#43\b|RevealNotOpen/.test(m) ? "Reveals open once every panel member has sealed a vote, or 12 hours after the first seal." : m.slice(0, 240) });
    }
    setBusy("");
  }

  async function act(o: Order, what: "appeal" | "execute") {
    setBusy(`${what}${o.intentId}`); setMsg(null);
    try {
      const c = await walletClient(addr, (xdr) => signWith(addr, xdr));
      const tx = what === "appeal" ? await c.appeal({ by: addr, intent_id: BigInt(o.intentId) }) : await c.execute_ruling({ intent_id: BigInt(o.intentId) });
      const sent = await tx.signAndSend();
      setMsg({ ok: true, text: what === "appeal" ? `Appealed: a new panel, with none of the first jurors, will rule on order #${o.intentId}.` : `The ruling on order #${o.intentId} is executed.`, hash: sent.sendTransactionResponse?.hash });
      load();
    } catch (e) { setMsg({ ok: false, text: String((e as Error).message).slice(0, 240) }); }
    setBusy("");
  }

  const inPool = !!addr && panel.pool.includes(addr);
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
          const member = !!addr && !!d?.panel.includes(addr);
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
                    Revealed votes: {d.votes.buyer.length} pay the buyer, {d.votes.seller.length} return to the seller; sealed votes stay hidden until the reveal ({Math.min(panel.k, d.panel.length)} of {d.panel.length} decide)
                  </span>
                  <span style={{ fontSize: "0.8rem", color: "#9ba19f" }}>
                    Drawn for this order: {d.panel.map((a) => <code key={a} style={{ marginRight: 6 }}>{short(a)}</code>)}
                  </span>
                  {d.evidence.map((x, k) => (
                    <p key={k} className="note-item"><b>{who(o, x.by)}:</b> {x.note}</p>
                  ))}
                  {d.evidence.length === 0 && <span style={{ fontSize: "0.8rem", color: "#9ba19f" }}>No notes yet.</span>}
                  {d.ruling && (
                    <p className="note">
                      <b>Ruled: {d.ruling.toBuyer ? "pay the buyer" : "return to the seller"}.</b>{" "}
                      {d.ruling.appellant
                        ? `Appealed by the ${who(o, d.ruling.appellant).toLowerCase()} (bond ${d.ruling.bond} USDC): the panel above is new, and its ruling is final.`
                        : now <= d.ruling.at + APPEAL_WINDOW
                          ? `The ${d.ruling.toBuyer ? "seller" : "buyer"} can appeal until ${new Date((d.ruling.at + APPEAL_WINDOW) * 1000).toLocaleString()}.`
                          : "The appeal window is over: anyone can execute it."}
                    </p>
                  )}
                  {d.ruling && !d.ruling.appellant && addr && (
                    <div className="actions">
                      {now <= d.ruling.at + APPEAL_WINDOW && (d.ruling.toBuyer ? addr === o.seller : addr === o.recipient) && (
                        <button className="btn ghost" disabled={!!busy} onClick={() => act(o, "appeal")}>Appeal (post 5% of the order)</button>
                      )}
                      {now > d.ruling.at + APPEAL_WINDOW && (
                        <button className="btn light" disabled={!!busy} onClick={() => act(o, "execute")}>Execute the ruling</button>
                      )}
                    </div>
                  )}
                </>
              )}
              {member && !voted && !sealed(o) && !(d?.ruling && !d.ruling.appellant) && (
                <div className="actions">
                  <button className="btn light" disabled={!!busy} onClick={() => vote(o, true)}>Seal a vote: pay the buyer</button>
                  <button className="btn ghost" disabled={!!busy} onClick={() => vote(o, false)}>Seal a vote: return to the seller</button>
                </div>
              )}
              {member && !voted && sealed(o) && (
                <div className="actions">
                  <button className="btn light" disabled={!!busy} onClick={() => reveal(o)}>Reveal my sealed vote</button>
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
            The contract draws 3 jurors from the staked pool, at random and in proportion to stake, never the buyer or the seller of
            that order and never anyone who joined in the last hour. A majority ({Math.max(panel.k, 2)} of 3) executes: pay the buyer, or
            return the USDC to the seller. Nothing else is possible.
          </li>
          <li>
            Ruling for the buyer moves 10% of the order from the seller&apos;s bond ({panel.bondBps / 100}% of each offer) to the buyer.
            If the bond is short, the insurance pool (20% of fees) pays the rest, up to what that seller&apos;s own sales paid into it, by rule: no one decides it.
          </li>
          <li>
            Orders of 100 USDC or more wait 24 hours after a ruling. The losing side can appeal once by posting 5% of the order: a new
            panel with none of the first jurors rules, and that ruling is final. Jurors of both rounds are judged against it, so a first
            panel that was overturned is the one that loses stake. The bond comes back if the appeal wins.
          </li>
          <li>If the panel has not ruled 7 days after the order expired, anyone can return it to the seller. A valid proof settles it at any time.</li>
        </ol>
        <h2 className="mt">The juror pool</h2>
        <p className="sub">
          {panel.pool.length} members, each staking {panel.stake} USDC. Anyone who has not lost a dispute as a seller can join, and leave
          again once no open dispute they sit on is left. A juror who votes against the ruling loses 10% of their stake to the jurors
          who voted with it, so the honest vote pays. If the pool is too small, the standing arbiters fill the seats:{" "}
          {panel.arbiters.map((a) => <code key={a} style={{ marginRight: 6 }}>{short(a)}</code>)}
        </p>
        <p className="sub">
          {!addr ? (
            <button type="button" className="linkish" style={{ color: "inherit" }} onClick={connect}>Connect a wallet to vote or join</button>
          ) : inPool ? (
            <button type="button" className="btn ghost" disabled={!!busy} onClick={() => pool(false)}>{busy === "leave" ? "Leaving…" : "Leave the pool, take my stake back"}</button>
          ) : (
            <button type="button" className="btn ghost" disabled={!!busy} onClick={() => pool(true)}>{busy === "join" ? "Staking…" : `Stake ${panel.stake} USDC and join`}</button>
          )}
        </p>
      </section>
    </div>
  );
}

"use client";

import { useEffect, useState } from "react";
import { Asset, BASE_FEE, Horizon, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { EXPERT, HORIZON_URL, PASSPHRASE, RAILS, USDC_ISSUER } from "@/lib/config";
import { walletClient } from "@/lib/ramp";

const CURRENCIES = ["EUR", "GBP", "BRL", "MXN", "ARS", "CHF", "CAD", "THB"];
const USDC = new Asset("USDC", USDC_ISSUER);

type F = typeof import("@stellar/freighter-api");
async function freighter(): Promise<F> {
  return import("@stellar/freighter-api");
}
async function sign(xdr: string, address: string) {
  const r = await (await freighter()).signTransaction(xdr, { networkPassphrase: PASSPHRASE, address });
  if (r.error) throw new Error(String(r.error));
  return { signedTxXdr: r.signedTxXdr, signerAddress: r.signerAddress };
}

export function SellForm() {
  const [addr, setAddr] = useState("");
  const [usdc, setUsdc] = useState<number | null>(null);
  const [currency, setCurrency] = useState("EUR");
  const [fair, setFair] = useState<number | null>(null);
  const [price, setPrice] = useState("");
  const [amount, setAmount] = useState("100");
  const [rail, setRail] = useState("demo");
  const [payee, setPayee] = useState("");
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string; hash?: string } | null>(null);
  const [mine, setMine] = useState<{ id: number; currency: string; available: number; price: number }[]>([]);

  useEffect(() => {
    setFair(null);
    fetch(`/api/fair?c=${currency}`).then((r) => r.json()).then((j) => {
      setFair(j.fair ?? null);
      if (j.fair) setPrice((j.fair * 1.01).toFixed(4));
    });
  }, [currency]);

  async function refresh(a = addr) {
    if (!a) return;
    try {
      const acct = await new Horizon.Server(HORIZON_URL).loadAccount(a);
      const b = acct.balances.find((x) => "asset_code" in x && x.asset_code === "USDC");
      setUsdc(b ? Number(b.balance) : 0);
    } catch { setUsdc(null); }
    const j = await fetch("/api/offers").then((r) => r.json());
    setMine((j.offers ?? []).filter((o: { seller: string }) => o.seller === a));
  }

  async function connect() {
    const r = await (await freighter()).requestAccess();
    if (r.error) return setMsg({ ok: false, text: `Freighter: ${r.error}` });
    setAddr(r.address);
    refresh(r.address);
  }

  async function getTestUsdc() {
    setBusy("swap"); setMsg(null);
    try {
      const h = new Horizon.Server(HORIZON_URL);
      const acct = await h.loadAccount(addr);
      const tb = new TransactionBuilder(acct, { fee: BASE_FEE, networkPassphrase: PASSPHRASE }).setTimeout(120);
      if (!acct.balances.some((b) => "asset_code" in b && b.asset_code === "USDC")) tb.addOperation(Operation.changeTrust({ asset: USDC }));
      tb.addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: "1500", destination: addr, destAsset: USDC, destAmount: "200" }));
      const { signedTxXdr } = await sign(tb.build().toXDR(), addr);
      const res = await h.submitTransaction(TransactionBuilder.fromXDR(signedTxXdr, PASSPHRASE));
      setMsg({ ok: true, text: "Swapped testnet XLM for 200 USDC on the Stellar DEX.", hash: res.hash });
      refresh();
    } catch (e) { setMsg({ ok: false, text: `Swap failed: ${(e as Error).message}` }); }
    setBusy("");
  }

  async function createOffer() {
    setBusy("offer"); setMsg(null);
    try {
      const c = await walletClient(addr, (x) => sign(x, addr));
      const tx = await c.create_offer({
        seller: addr,
        amount: BigInt(Math.round(Number(amount) * 1e7)),
        currency,
        price_e7: BigInt(Math.round(Number(price) * 1e7)),
        provider: rail,
        payee: Buffer.from(payee.trim()),
      });
      const sent = await tx.signAndSend();
      setMsg({ ok: true, text: `Offer #${sent.result} is live. Buyers can see it on the Buy page now.`, hash: sent.sendTransactionResponse?.hash });
      refresh();
    } catch (e) { setMsg({ ok: false, text: friendly(e) }); }
    setBusy("");
  }

  async function withdraw(id: number, available: number) {
    setBusy(`w${id}`); setMsg(null);
    try {
      const c = await walletClient(addr, (x) => sign(x, addr));
      const sent = await (await c.withdraw({ offer_id: BigInt(id), amount: BigInt(Math.round(available * 1e7)) })).signAndSend();
      setMsg({ ok: true, text: `Withdrew ${available} USDC from offer #${id}.`, hash: sent.sendTransactionResponse?.hash });
      refresh();
    } catch (e) { setMsg({ ok: false, text: friendly(e) }); }
    setBusy("");
  }

  const delta = fair && Number(price) ? ((Number(price) - fair) / fair) * 100 : null;

  if (!addr) {
    return (
      <div className="panel" style={{ maxWidth: 560, marginTop: 28 }}>
        <h2>Connect your seller wallet</h2>
        <p className="muted">Selling needs a wallet that can sign: install Freighter and switch it to testnet.</p>
        <button className="btn wide" onClick={connect}>Connect Freighter</button>
        {msg && <p className="err" role="alert">{msg.text}</p>}
      </div>
    );
  }

  return (
    <div className="two">
      <section className="panel">
        <h2>New offer</h2>
        <p className="muted small">Wallet {addr.slice(0, 4)}…{addr.slice(-4)} holds {usdc ?? "–"} USDC.</p>
        {usdc !== null && usdc < Number(amount) && (
          <button className="btn ghost" onClick={getTestUsdc} disabled={!!busy}>{busy === "swap" ? "Swapping…" : "Get 200 testnet USDC"}</button>
        )}
        <div className="field">
          <label htmlFor="cur">Currency you want to receive</label>
          <select id="cur" value={currency} onChange={(e) => setCurrency(e.target.value)}>
            {CURRENCIES.map((c) => <option key={c}>{c}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="price">Your price ({currency} per USDC)</label>
          <input id="price" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
          <span className="muted small">
            {fair ? `Reflector rate: ${fair.toFixed(4)}. ${delta !== null ? `You are ${delta.toFixed(1)}% ${delta >= 0 ? "above" : "below"} it; the limit is 3%.` : ""}` : "Loading the oracle rate…"}
          </span>
        </div>
        <div className="field">
          <label htmlFor="amt">USDC to lock</label>
          <input id="amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </div>
        <div className="field">
          <label htmlFor="rail">How buyers pay you</label>
          <select id="rail" value={rail} onChange={(e) => setRail(e.target.value)}>
            {Object.entries(RAILS).map(([k, r]) => <option key={k} value={k} disabled={k !== "demo"}>{r.label}{k !== "demo" ? " (needs Reclaim provider)" : ""}</option>)}
          </select>
          <span className="muted small">{RAILS[rail].hint}</span>
        </div>
        <div className="field">
          <label htmlFor="payee">Your account on that rail</label>
          <input id="payee" placeholder="IBAN, PIX key or account id, exactly as the payment app shows it" value={payee} onChange={(e) => setPayee(e.target.value)} />
        </div>
        <button className="btn wide" disabled={!!busy || !payee.trim() || !Number(amount)} onClick={createOffer}>
          {busy === "offer" ? "Locking USDC…" : `Lock ${amount} USDC and list it`}
        </button>
        {msg && (
          <p className={msg.ok ? "" : "err"} role="status" style={msg.ok ? { marginTop: 14 } : undefined}>
            {msg.text} {msg.hash && <a href={`${EXPERT}/tx/${msg.hash}`} target="_blank" rel="noreferrer">View transaction</a>}
          </p>
        )}
      </section>
      <section className="panel">
        <h2>Your offers</h2>
        {mine.length === 0 && <p className="muted">Nothing listed from this wallet yet.</p>}
        <div className="offers">
          {mine.map((o) => (
            <div key={o.id} className="offer" style={{ cursor: "default" }}>
              <span className="cur-badge">{o.currency}</span>
              <span>#{o.id}: {o.available} USDC at {o.price.toFixed(4)}</span>
              <button className="btn ghost" disabled={!!busy} onClick={() => withdraw(o.id, o.available)}>{busy === `w${o.id}` ? "Withdrawing…" : "Withdraw"}</button>
            </div>
          ))}
        </div>
        <p className="muted small" style={{ marginTop: 16 }}>
          USDC reserved by a buyer stays locked until they prove payment or the reservation expires after an hour. Your
          completed sales build an on-chain record that buyers see next to your offer.
        </p>
      </section>
    </div>
  );
}

function friendly(e: unknown) {
  const m = String((e as Error)?.message ?? e);
  if (m.includes("#3)")) return "That price is more than 3% away from the oracle rate. Move it closer.";
  if (m.includes("#4)")) return "The oracle has no rate for that currency on testnet.";
  if (/balance|underfunded|#10\)/i.test(m)) return "Not enough USDC in this wallet.";
  return m.slice(0, 240);
}

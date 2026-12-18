"use client";

import { useEffect, useMemo, useState } from "react";
import { Bridge } from "./Bridge";
import { EXPERT, HORIZON_URL, PASSPHRASE, USDC_ISSUER } from "@/lib/config";

type OfferRow = { id: number; seller: string; currency: string; price: number; fair: number; provider: string; rail: string; available: number; fills: number; volume: number };
type Intent = { intentId: number; fiatDue: string; currency: string; payee: string; provider: string; amount: string; expires: number; hash?: string; resumed?: boolean };

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;

/** SEP-10 sign-in against this anchor; returns the session token. */
async function signIn(account: string, sign: (xdr: string) => Promise<string>): Promise<string> {
  const ch = await fetch(`/auth?account=${account}`).then((r) => r.json());
  if (!ch.transaction) throw new Error(ch.error ?? "could not get a sign-in challenge");
  const r = await fetch("/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ transaction: await sign(ch.transaction) }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? "sign-in failed");
  return j.token;
}

async function post<T>(url: string, data: unknown): Promise<T> {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(data) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error ?? `request failed (${r.status})`);
  return j;
}

export function BuyFlow({ token, account: fixedAccount, presetAmount }: { token?: string; account?: string; presetAmount?: string }) {
  const [offers, setOffers] = useState<OfferRow[] | null>(null);
  const [offerId, setOfferId] = useState<number | null>(null);
  const [amount, setAmount] = useState(presetAmount ?? "10");
  const [account, setAccount] = useState(fixedAccount ?? "");
  const [intent, setIntent] = useState<Intent | null>(null);
  const [step, setStep] = useState(0);
  const [busy, setBusy] = useState(false);
  const [making, setMaking] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<{ hash?: string; context?: string } | null>(null);
  const [now, setNow] = useState(0);
  const [testSecret, setTestSecret] = useState("");
  const [session, setSession] = useState(token ?? "");

  useEffect(() => {
    fetch("/api/offers").then((r) => r.json()).then((j) => {
      setOffers(j.offers);
      if (j.offers?.length) setOfferId(j.offers[0].id);
    }).catch(() => setErr("Could not load offers. Refresh to try again."));
  }, []);
  useEffect(() => {
    const tick = () => setNow(Date.now() / 1000);
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);

  const offer = offers?.find((o) => o.id === offerId);
  const fiatPreview = useMemo(() => (offer && Number(amount) > 0 ? (Math.ceil(Number(amount) * offer.price * 100) / 100).toFixed(2) : "–"), [offer, amount]);

  async function connectFreighter() {
    setErr("");
    try {
      const f = await import("@stellar/freighter-api");
      const r = await f.requestAccess();
      if (r.error) throw new Error(String(r.error));
      setSession(await signIn(r.address, async (xdr) => {
        const s = await f.signTransaction(xdr, { networkPassphrase: PASSPHRASE, address: r.address });
        if (s.error) throw new Error(String(s.error));
        return s.signedTxXdr;
      }));
      setAccount(r.address);
    } catch (e) {
      setErr(`Freighter: ${(e as Error).message}. You can also make a testnet wallet below.`);
    }
  }

  /** Testnet convenience: a funded keypair with a USDC trustline, made in this browser. */
  async function makeTestWallet() {
    setMaking(true); setErr("");
    try {
      const { Asset, BASE_FEE, Horizon, Keypair, Operation, TransactionBuilder } = await import("@stellar/stellar-sdk");
      const kp = Keypair.random();
      const fb = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
      if (!fb.ok) throw new Error("friendbot is busy, try again in a moment");
      const h = new Horizon.Server(HORIZON_URL);
      const tx = new TransactionBuilder(await h.loadAccount(kp.publicKey()), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
        .addOperation(Operation.changeTrust({ asset: new Asset("USDC", USDC_ISSUER) })).setTimeout(60).build();
      tx.sign(kp);
      await h.submitTransaction(tx);
      setSession(await signIn(kp.publicKey(), async (xdr) => {
        const c = TransactionBuilder.fromXDR(xdr, PASSPHRASE);
        c.sign(kp);
        return c.toXDR();
      }));
      setAccount(kp.publicKey());
      setTestSecret(kp.secret());
    } catch (e) { setErr(`Could not create a test wallet: ${(e as Error).message}`); }
    setMaking(false);
  }

  async function reserve() {
    if (!offer) return;
    setBusy(true); setErr("");
    try {
      const i = await post<Intent>("/api/reserve", { token: session, offerId: offer.id, amount });
      setIntent(i);
      setStep(1);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  async function proveDemo() {
    if (!intent) return;
    setBusy(true); setErr(""); setStep(2);
    try {
      const r = await post<{ hash: string; claim: { context: string } }>("/api/prove-demo", { intentId: intent.intentId });
      setResult({ hash: r.hash, context: r.claim.context });
      setStep(4);
    } catch (e) { setErr((e as Error).message); setStep(1); }
    setBusy(false);
  }

  async function proveReclaim() {
    if (!intent) return;
    setBusy(true); setErr("");
    try {
      const r = await post<{ requestUrl: string }>("/api/reclaim/start", { intentId: intent.intentId });
      window.open(r.requestUrl, "_blank", "noopener");
      setStep(2);
      // the proof reaches our callback and the contract settles; watch for the intent to close
      const poll = setInterval(async () => {
        const s = await fetch(`/api/intent?id=${intent.intentId}`).then((x) => x.json());
        if (s.settled) { clearInterval(poll); setResult({}); setStep(4); setBusy(false); }
      }, 4000);
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  const left = intent ? Math.max(0, Math.floor(intent.expires - now)) : 0;

  return (
    <section className="panel" aria-live="polite">
      <Bridge step={step} fiat={offer?.currency ?? intent?.currency ?? "fiat"} />

      {step === 0 && (
        <>
          <h2>Buy USDC</h2>
          <p className="muted small">Pick a seller. The rate is checked against the Reflector oracle when you reserve.</p>
          <div className="offers" role="group" aria-label="Sellers">
            {offers === null && <p className="muted">Loading sellers from the contract…</p>}
            {offers?.length === 0 && <p className="muted">No seller has USDC listed right now. List some on the Sell page.</p>}
            {offers?.map((o) => (
              <button key={o.id} type="button" className="offer" aria-pressed={o.id === offerId} onClick={() => setOfferId(o.id)}>
                <span className="cur-badge">{o.currency}</span>
                <span>
                  {o.rail}
                  <br />
                  <span className="muted small">{short(o.seller)} has {o.available.toFixed(0)} USDC, {o.fills} completed sale{o.fills === 1 ? "" : "s"}</span>
                </span>
                <span>
                  <span className="rate">{o.price.toFixed(4)} {o.currency}</span>
                  <br />
                  <span className="delta">{(((o.price - o.fair) / o.fair) * 100).toFixed(1)}% vs oracle</span>
                </span>
              </button>
            ))}
          </div>
          <div className="field">
            <label htmlFor="amt">USDC to buy</label>
            <input id="amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
            <span className="muted small">You will pay {fiatPreview} {offer?.currency}</span>
          </div>
          {!fixedAccount && (
            <div className="field">
              <span style={{ fontWeight: 700, fontSize: "0.95rem" }}>Your Stellar wallet</span>
              <span className="muted small">
                {account ? `Signed in as ${short(account)}. USDC goes here.` : "Sign in so the USDC can only go to an account you control."}
              </span>
              <div className="row">
                <button type="button" className="btn ghost" onClick={connectFreighter}>Sign in with Freighter</button>
                <button type="button" className="btn ghost" disabled={making} onClick={makeTestWallet}>{making ? "Creating and funding…" : "Make me a testnet wallet"}</button>
              </div>
              {testSecret && <p className="muted small">Test wallet ready with a USDC trustline. Its secret key, if you want to import it into a wallet: <code>{testSecret}</code></p>}
            </div>
          )}
          {fixedAccount && <p className="muted small" style={{ marginTop: 16 }}>USDC goes to your wallet account {short(fixedAccount)}.</p>}
          <button className="btn wide" disabled={busy || making || !offer || !account || !session} onClick={reserve}>
            {busy ? "Reserving on-chain…" : `Reserve ${amount || 0} USDC`}
          </button>
        </>
      )}

      {intent && step >= 1 && step < 4 && (
        <>
          <h2>Pay the seller</h2>
          {intent.resumed && <p className="small">This address already had an open order, so you are continuing it.</p>}
          <p className="muted small">
            The escrow holds {Number(intent.amount) / 1e7} USDC for you for the next {Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}.
          </p>
          <div className="pay">
            <span className="small" style={{ color: "#a9bdb8" }}>Send exactly</span>
            <div className="big-amt">{intent.fiatDue} {intent.currency}</div>
            <dl>
              <dt>To</dt><dd>{intent.payee}</dd>
              <dt>With</dt><dd>{intent.provider === "demo" ? "Titian Demo Bank (simulated)" : intent.provider}</dd>
              <dt>Order</dt><dd>#{intent.intentId}</dd>
            </dl>
          </div>
          {intent.provider === "demo" ? (
            <>
              <p className="small muted" style={{ marginTop: 14 }}>
                On testnet the bank is simulated: a test attestor signs the transfer record in the same format Reclaim attestors use, and the contract verifies it exactly like a real one.
              </p>
              <button className="btn wood wide" disabled={busy} onClick={proveDemo}>
                {busy ? "Verifying the proof on Stellar…" : `Send ${intent.fiatDue} ${intent.currency} and prove it`}
              </button>
            </>
          ) : (
            <button className="btn wood wide" disabled={busy} onClick={proveReclaim}>
              {busy ? "Waiting for your Reclaim proof…" : "I've paid: prove it with Reclaim"}
            </button>
          )}
        </>
      )}

      {step === 4 && intent && (
        <>
          <div className="done-amt">+{Number(intent.amount) / 1e7} USDC</div>
          <p>The escrow released your USDC. The contract checked, on-chain:</p>
          <ul className="checks">
            <li>the transfer record is signed by an attestor trusted for this payment rail</li>
            <li>{intent.fiatDue} {intent.currency} or more was paid</li>
            <li>it went to the seller&apos;s account {intent.payee}</li>
            <li>the proof was made for order #{intent.intentId}, so nobody else can reuse it</li>
            <li>this bank transfer was never used before</li>
          </ul>
          {result?.hash && (
            <p style={{ marginTop: 16 }}>
              <a href={`${EXPERT}/tx/${result.hash}`} target="_blank" rel="noreferrer">See the settlement on Stellar Expert</a>
            </p>
          )}
          {result?.context && (
            <details style={{ marginTop: 10 }}>
              <summary className="small">Show the signed transfer record</summary>
              <pre className="small" style={{ whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{JSON.stringify(JSON.parse(result.context), null, 2)}</pre>
            </details>
          )}
          {token ? (
            <p className="muted small" style={{ marginTop: 16 }}>You can close this window. Your wallet will show the deposit as completed.</p>
          ) : (
            <button className="btn ghost wide" onClick={() => { setStep(0); setIntent(null); setResult(null); }}>Buy more</button>
          )}
        </>
      )}

      {err && <p className="err" role="alert">{err}</p>}
    </section>
  );
}

"use client";

import { useEffect, useMemo, useState } from "react";
import { Steps } from "./Bridge";
import { EXPERT, HORIZON_URL, PASSPHRASE, USDC_ISSUER } from "@/lib/config";

type OfferRow = { id: number; seller: string; currency: string; price: number; fair: number; provider: string; rail: string; available: number; fills: number; volume: number };
type Intent = {
  intentId: number; fiatDue: string; currency: string; payee: string; provider: string; rail: string;
  amount: string; fee: string; expires: number; disputed: boolean; hash?: string; resumed?: boolean;
};

const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
const usdc = (stroops: string | number) => Number(stroops) / 1e7;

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

/** Big number with smaller cents, as on a wallet balance. */
function Amount({ value, unit }: { value: number; unit: string }) {
  const [i, f] = (Number.isFinite(value) ? value : 0).toFixed(2).split(".");
  return (
    <div className="balance">
      {Number(i).toLocaleString("en-US")}<small>.{f}</small>
      <span className="unit">{unit}</span>
    </div>
  );
}

export function BuyFlow({
  token, account: fixedAccount, presetAmount, presetOffer, hero,
}: { token?: string; account?: string; presetAmount?: string; presetOffer?: number; hero?: boolean }) {
  const [offers, setOffers] = useState<OfferRow[] | null>(null);
  const [feeBps, setFeeBps] = useState(25);
  const [currency, setCurrency] = useState("");
  const [offerId, setOfferId] = useState<number | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [amount, setAmount] = useState(presetAmount ?? "10");
  const [account, setAccount] = useState(fixedAccount ?? "");
  const [session, setSession] = useState(token ?? "");
  const [limit, setLimit] = useState<number | null>(null);
  const [intent, setIntent] = useState<Intent | null>(null);
  const [step, setStep] = useState(0); // 0 choose, 1 pay, 3 dispute, 4 done
  const [busy, setBusy] = useState<false | "reserve" | "prove" | "dispute">(false);
  const [making, setMaking] = useState(false);
  const [err, setErr] = useState("");
  const [result, setResult] = useState<{ hash?: string; context?: string } | null>(null);
  const [now, setNow] = useState(0);
  const [testSecret, setTestSecret] = useState("");

  useEffect(() => {
    fetch("/api/offers").then((r) => r.json()).then((j) => {
      const list: OfferRow[] = j.offers ?? [];
      setOffers(list);
      setFeeBps(j.feeBps ?? 25);
      const preset = list.find((o) => o.id === presetOffer);
      setCurrency(preset?.currency ?? list[0]?.currency ?? "");
      if (preset) setOfferId(preset.id);
    }).catch(() => setErr("Could not load sellers. Refresh to try again."));
  }, [presetOffer]);
  useEffect(() => {
    const tick = () => setNow(Date.now() / 1000);
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!account) return;
    fetch(`/api/account?a=${account}`).then((r) => r.json()).then((j) => setLimit(j.limit ?? null)).catch(() => {});
  }, [account, step]);

  const inCur = useMemo(() => (offers ?? []).filter((o) => o.currency === currency).sort((a, b) => a.price - b.price), [offers, currency]);
  const want = Number(amount) || 0;
  // the cheapest seller who can fill the order, unless the buyer picked one
  const best = inCur.find((o) => o.available >= want) ?? inCur[0];
  const offer = inCur.find((o) => o.id === offerId) ?? best;
  const currencies = useMemo(() => [...new Set((offers ?? []).map((o) => o.currency))], [offers]);
  const fiat = offer && want > 0 ? Math.ceil(want * offer.price * 100) / 100 : 0;
  const net = want * (1 - feeBps / 10_000);
  const max = Math.floor(Math.min(limit ?? 100, offer?.available ?? 0));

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
      setErr(`Freighter: ${(e as Error).message}. You can also make a testnet wallet.`);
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
    setBusy("reserve"); setErr("");
    try {
      const i = await post<Intent>("/api/reserve", { token: session, offerId: offer.id, amount });
      setIntent(i);
      setStep(i.disputed ? 3 : 1);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  function watchUntilSettled(id: number) {
    const poll = setInterval(async () => {
      const s = await fetch(`/api/intent?id=${id}`).then((x) => x.json()).catch(() => ({}));
      if (s.settled) { clearInterval(poll); setResult((r) => r ?? {}); setStep(4); setBusy(false); }
    }, 4000);
  }

  async function proveDemo() {
    if (!intent) return;
    setBusy("prove"); setErr("");
    try {
      const r = await post<{ hash: string; claim: { context: string } }>("/api/prove-demo", { intentId: intent.intentId });
      setResult({ hash: r.hash, context: r.claim.context });
      setStep(4);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  async function proveReclaim() {
    if (!intent) return;
    setBusy("prove"); setErr("");
    try {
      const r = await post<{ requestUrl: string }>("/api/reclaim/start", { intentId: intent.intentId });
      window.open(r.requestUrl, "_blank", "noopener");
      watchUntilSettled(intent.intentId); // the proof reaches our callback and the contract settles
    } catch (e) { setErr((e as Error).message); setBusy(false); }
  }

  async function openDispute() {
    if (!intent) return;
    setBusy("dispute"); setErr("");
    try {
      await post("/api/dispute", { token: session, intentId: intent.intentId });
      setIntent({ ...intent, disputed: true });
      setStep(3);
      watchUntilSettled(intent.intentId);
    } catch (e) { setErr((e as Error).message); }
    setBusy(false);
  }

  const left = intent ? Math.max(0, Math.floor(intent.expires - now)) : 0;
  const shownUsdc = intent ? usdc(intent.amount) - usdc(intent.fee) : net;
  const delta = offer ? ((offer.price - offer.fair) / offer.fair) * 100 : 0;
  const isDemo = (intent?.provider ?? offer?.provider) === "demo";

  return (
    <div className="hero-stage" id="buy">
      <section className="wallet" aria-live="polite" aria-label="Buy USDC">
        <div className="wallet-top">
          <div className="who">
            <span className="av" aria-hidden="true" />
            <span>
              {account ? "Your wallet" : "Not signed in"}
              <br />
              <span className="addr">{account ? short(account) : "Sign in below to buy"}</span>
            </span>
          </div>
          <Amount value={shownUsdc} unit="USDC" />
          <div className="delta">
            {step === 4 ? "Released to your wallet" : offer ? `${offer.price.toFixed(4)} ${offer.currency} per USDC, ${delta >= 0 ? "+" : ""}${delta.toFixed(1)}% vs oracle` : "Loading sellers…"}
          </div>
        </div>
        <Steps step={step === 3 ? 2 : step} />

        <div className="wallet-body">
          {step === 0 && (
            <>
              <div className="amount-box">
                <div className="top-line">
                  <label htmlFor="amt" className="sr-only" style={{ position: "absolute", left: -9999 }}>USDC to buy</label>
                  <input id="amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))} />
                  <span className="chip"><i aria-hidden="true" />USDC</span>
                </div>
                <div className="meta">
                  <span>You pay {fiat ? fiat.toFixed(2) : "–"} {offer?.currency}</span>
                  <span>{limit !== null ? `Your limit ${limit} USDC` : "New accounts: up to 100"}</span>
                </div>
              </div>
              <div className="quick" role="group" aria-label="Quick amounts">
                {[10, 25, 50].map((v) => (
                  <button key={v} type="button" aria-pressed={want === v} onClick={() => setAmount(String(v))}>{v}</button>
                ))}
                <button type="button" aria-pressed={want === max && max > 0} onClick={() => setAmount(String(max))}>Max</button>
              </div>

              {currencies.length > 1 && (
                <div className="cur-tabs" role="group" aria-label="Currency you pay with">
                  {currencies.map((c) => (
                    <button key={c} type="button" aria-pressed={c === currency} onClick={() => { setCurrency(c); setOfferId(null); setShowAll(false); }}>
                      Pay in {c}
                    </button>
                  ))}
                </div>
              )}

              <div className="list" role="group" aria-label="Sellers">
                {offers === null && <p className="sub mt">Loading sellers from the contract…</p>}
                {offers?.length === 0 && <p className="sub mt">No seller has USDC listed right now. List some on the Sell page.</p>}
                {(showAll ? inCur : offer ? [offer] : []).map((o) => (
                  <button key={o.id} type="button" className="item" aria-pressed={o.id === offer?.id} onClick={() => setOfferId(o.id)}>
                    <span>
                      <span className="name">{o.price.toFixed(4)} {o.currency}</span>
                      <br />
                      <span className="k">{o.rail}, seller {short(o.seller)}, {o.fills} completed sale{o.fills === 1 ? "" : "s"}</span>
                    </span>
                    <span className="v">
                      {o.available.toFixed(0)} USDC
                      <br />
                      <span className="k">{o.id === best?.id ? "cheapest" : `${(((o.price - o.fair) / o.fair) * 100).toFixed(1)}% vs oracle`}</span>
                    </span>
                  </button>
                ))}
              </div>
              {inCur.length > 1 && (
                <button type="button" className="linkish" onClick={() => setShowAll(!showAll)}>
                  {showAll ? "Show only the best price" : `Compare all ${inCur.length} sellers`}
                </button>
              )}

              {!fixedAccount && !session && (
                <>
                  <p className="sub mt">Sign in so the USDC can only go to an account you control.</p>
                  <div className="signin">
                    <button type="button" className="btn light plain" onClick={connectFreighter}>Freighter</button>
                    <button type="button" className="btn ghost plain" disabled={making} onClick={makeTestWallet}>{making ? "Creating…" : "Test wallet"}</button>
                  </div>
                </>
              )}
              {testSecret && <p className="secret">Test wallet ready with a USDC trustline. Secret key, to import it elsewhere: <code>{testSecret}</code></p>}

              <button className="btn light wide mt" disabled={!!busy || making || !offer || !account || !session || want <= 0} onClick={reserve}>
                {busy === "reserve" ? "Reserving on-chain…" : `Reserve ${want || 0} USDC`}
              </button>
              <p className="note">
                {(feeBps / 100).toFixed(2)}% fee, taken in USDC. The price is checked against the Reflector oracle when you reserve.
              </p>
            </>
          )}

          {intent && (step === 1 || step === 3) && (
            <>
              <h2>{step === 3 ? "Order in dispute" : "Pay the seller"}</h2>
              {intent.resumed && <p className="sub">This account already had an open order, so you are continuing it.</p>}
              {step === 1 ? (
                <p className="sub">
                  The escrow holds {usdc(intent.amount)} USDC for you for <span className="timer">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span>
                </p>
              ) : (
                <p className="sub">
                  Order #{intent.intentId} is frozen, so it cannot expire. The arbiter will send it to you or back to the seller. The
                  seller can also release it, and a proof still settles it at once.
                </p>
              )}
              <div className="pay-card">
                <span>Send exactly</span>
                <div className="big">{intent.fiatDue} {intent.currency}</div>
                <dl>
                  <dt>To</dt><dd>{intent.payee || "ask the anchor: account unavailable"}</dd>
                  <dt>With</dt><dd>{isDemo ? "Titian Demo Bank (simulated)" : intent.rail}</dd>
                  <dt>Order</dt><dd>#{intent.intentId}</dd>
                </dl>
              </div>
              {isDemo ? (
                <>
                  <button className="btn light wide" disabled={!!busy} onClick={proveDemo}>
                    {busy === "prove" ? "Verifying the proof on Stellar…" : `Send ${intent.fiatDue} ${intent.currency} and prove it`}
                  </button>
                  <p className="note">
                    On testnet the bank is simulated: a test attestor signs the transfer record in the format Reclaim attestors use, and the contract verifies it the same way.
                  </p>
                </>
              ) : (
                <button className="btn light wide" disabled={!!busy} onClick={proveReclaim}>
                  {busy === "prove" ? "Waiting for your Reclaim proof…" : "I've paid: prove it with Reclaim"}
                </button>
              )}
              {step === 1 && session && (
                <button type="button" className="linkish" disabled={!!busy} onClick={openDispute}>
                  {busy === "dispute" ? "Freezing the order…" : "I paid but the proof fails: open a dispute"}
                </button>
              )}
            </>
          )}

          {step === 4 && intent && (
            <>
              <div className="done-amt">+{shownUsdc.toFixed(2)} USDC</div>
              <p className="sub">The escrow released your USDC{usdc(intent.fee) > 0 ? ` (fee ${usdc(intent.fee)} USDC)` : ""}. Checked on-chain:</p>
              <ul className="checks">
                <li>the transfer record is signed by an attestor this offer trusts</li>
                <li>{intent.fiatDue} {intent.currency} or more was paid</li>
                <li>it went to the seller&apos;s account (matched by hash)</li>
                <li>the proof was made for order #{intent.intentId}</li>
                <li>this bank transfer was never used before</li>
              </ul>
              {result?.hash && (
                <p className="mt">
                  <a href={`${EXPERT}/tx/${result.hash}`} target="_blank" rel="noreferrer" className="dot">See the settlement on Stellar Expert</a>
                </p>
              )}
              {result?.context && (
                <details>
                  <summary>Show the signed transfer record</summary>
                  <pre>{JSON.stringify(JSON.parse(result.context), null, 2)}</pre>
                </details>
              )}
              {token ? (
                <p className="note">You can close this window. Your wallet will show the deposit as completed.</p>
              ) : (
                <button className="btn ghost wide mt" onClick={() => { setStep(0); setIntent(null); setResult(null); }}>Buy more</button>
              )}
            </>
          )}

          {err && <p className="err" role="alert">{err}</p>}
        </div>
      </section>

      {hero && offer && (
        <aside className="float" aria-label="Oracle check">
          <div className="k">Reflector oracle, 5-record average</div>
          <div className="display">{offer.fair.toFixed(4)} {offer.currency}</div>
          <div className="k" style={{ marginTop: 10 }}>Best seller</div>
          <div>{offer.price.toFixed(4)} {offer.currency} ({delta >= 0 ? "+" : ""}{delta.toFixed(1)}%)</div>
          <div className="k" style={{ marginTop: 10 }}>Offers more than 3% away cannot be listed or bought from.</div>
        </aside>
      )}
    </div>
  );
}

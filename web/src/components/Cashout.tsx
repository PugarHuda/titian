"use client";
// Cash out to any QR code through the anchor. The page plays the wallet (a test account) or uses
// the connected one: quote -> send USDC with the memo to the anchor's Fystack MPC treasury ->
// settle, where the anchor pays the QR through Gaian and the treasury refills it under policy.
import { useEffect, useState } from "react";
import { Asset, BASE_FEE, Horizon, Keypair, Memo, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import { EXPERT, HORIZON_URL, PASSPHRASE, USDC_ISSUER } from "@/lib/config";
import { connectWallet, signIn, signWith } from "@/lib/wallet";
import { useT } from "./Lang";

type Quote = { to: string; memo: string; usdc: string; fiat: string; fiatCurrency: string; rate?: number; beneficiary?: Record<string, unknown> };
type Done = { payment: string; orderId: string; usdc: string; deposit: { status: string }; gaian: { statusLabel: string }; refill: { status: string; auto_approved?: boolean; error?: string } };
type Treasury = { address: string; custody: string; balances: { asset: string; balance: string; onHold: string }[]; policies: { name: string; status: string; rules?: string[] }[]; recent: { direction: string; amount: string; asset: string; status: string; hash: string; at: string }[]; gaianRates: Record<string, { fiat: string; rate: number }> };

const SAMPLE = { BR: "PIX sandbox code, 25 BRL", VN: "VietQR sandbox code, 50 000 VND" } as const;

export function Cashout() {
  const t = useT();
  const [country, setCountry] = useState<"BR" | "VN">("BR");
  const [qr, setQr] = useState("");
  const [amount, setAmount] = useState("");
  const [step, setStep] = useState("");
  const [err, setErr] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  const [deposit, setDeposit] = useState("");
  const [done, setDone] = useState<Done | null>(null);
  const [tr, setTr] = useState<Treasury | null>(null);
  useEffect(() => { fetch("/api/treasury").then((r) => r.json()).then((j) => !j.error && setTr(j)).catch(() => {}); }, [done]);

  async function run(useWallet: boolean) {
    setErr(""); setQuote(null); setDone(null); setDeposit("");
    try {
      const h = new Horizon.Server(HORIZON_URL);
      const usdc = new Asset("USDC", USDC_ISSUER);
      let account: string, sign: (xdr: string) => Promise<string>;
      if (useWallet) {
        account = await connectWallet();
        sign = async (xdr) => (await signWith(account, xdr)).signedTxXdr;
      } else {
        const kp = Keypair.random();
        account = kp.publicKey();
        sign = async (xdr) => { const x = TransactionBuilder.fromXDR(xdr, PASSPHRASE); x.sign(kp); return x.toXDR(); };
        setStep(t("Funding a test wallet with 20 USDC…"));
        if (!(await fetch(`https://friendbot.stellar.org?addr=${account}`)).ok) throw new Error("Friendbot did not fund the account, try again");
        const setup = new TransactionBuilder(await h.loadAccount(account), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
          .addOperation(Operation.changeTrust({ asset: usdc }))
          .addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: "500", destination: account, destAsset: usdc, destAmount: "20" }))
          .setTimeout(120).build();
        await h.submitTransaction(TransactionBuilder.fromXDR(await sign(setup.toXDR()), PASSPHRASE));
      }
      setStep(t("Signing in with SEP-10…"));
      const jwt = await signIn(account, sign);
      const call = async <T,>(body: unknown): Promise<T> => {
        const j = await fetch("/api/cashout", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${jwt}` }, body: JSON.stringify(body) }).then((r) => r.json());
        if (j.error) throw new Error(j.error);
        return j;
      };
      setStep(t("Gaian is reading the QR code and pricing it…"));
      const q = await call<Quote>({ action: "quote", country, ...(qr.trim() ? { qr: qr.trim() } : {}), ...(amount ? { amount: Number(amount) } : {}) });
      setQuote(q);
      setStep(t("Sending {n} USDC to the Fystack treasury…", { n: q.usdc }));
      const pay = new TransactionBuilder(await h.loadAccount(account), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
        .addOperation(Operation.payment({ destination: q.to, asset: usdc, amount: q.usdc }))
        .addMemo(Memo.text(q.memo))
        .setTimeout(120).build();
      const sent = await h.submitTransaction(TransactionBuilder.fromXDR(await sign(pay.toXDR()), PASSPHRASE));
      setDeposit(sent.hash);
      setStep(t("The anchor is paying the QR through Gaian…"));
      setDone(await call<Done>({ action: "settle", memo: q.memo, hash: sent.hash }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setStep("");
    }
  }

  const who = quote?.beneficiary as { merchantName?: string; beneficiaryName?: string; name?: string; isValid?: boolean } | undefined;
  return (
    <div className="two">
      <div className="panel">
        <h2>{t("Pay a QR code with USDC")}</h2>
        <div className="field">
          <label htmlFor="co-country">{t("Country")}</label>
          <select id="co-country" value={country} onChange={(e) => setCountry(e.target.value as "BR" | "VN")}>
            <option value="BR">Brazil · PIX</option>
            <option value="VN">Vietnam · VietQR</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="co-qr">{t("QR code text (empty: {s})", { s: SAMPLE[country] })}</label>
          <textarea id="co-qr" rows={3} value={qr} onChange={(e) => setQr(e.target.value)} placeholder="000201…" />
        </div>
        <div className="field">
          <label htmlFor="co-amt">{t("Amount in {c} (empty: the sample amount)", { c: country === "BR" ? "BRL" : "VND" })}</label>
          <input id="co-amt" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} />
        </div>
        <button type="button" className="btn light wide mt" disabled={!!step} onClick={() => run(false)}>{step || t("Try it with a test wallet")}</button>
        <button type="button" className="btn wide mt" disabled={!!step} onClick={() => run(true)}>{t("Pay from my wallet")}</button>
        {err && <p className="err" role="alert">{err}</p>}
        <ol className="checks mt" aria-live="polite">
          {quote && <li className="yes"><b>{t("Quote (Gaian)")}</b> {quote.usdc} USDC → {quote.fiat} {quote.fiatCurrency}{who ? ` · ${who.merchantName ?? who.beneficiaryName ?? who.name ?? (who.isValid ? t("valid QR") : "")}` : ""} · memo {quote.memo}</li>}
          {deposit && <li className="yes"><b>{t("Into the treasury (Fystack MPC)")}</b> {quote?.to.slice(0, 6)}… <a href={`${EXPERT}/tx/${deposit}`} target="_blank" rel="noreferrer">{t("deposit")}</a></li>}
          {done && <li className={done.gaian.statusLabel === "completed" ? "yes" : "no"}><b>{t("Paid out (Gaian)")}</b> {done.usdc} USDC, {done.gaian.statusLabel} · Fystack: {done.deposit.status} <a href={`${EXPERT}/tx/${done.payment}`} target="_blank" rel="noreferrer">{t("payment")}</a></li>}
          {done && <li className={done.refill.error ? "no" : "yes"}><b>{t("Treasury refill (Fystack policy)")}</b> {done.refill.error ?? (done.refill.auto_approved ? t("approved by policy") : done.refill.status.replaceAll("_", " ").toLowerCase())}</li>}
        </ol>
      </div>
      <div className="panel">
        <h2>{t("The anchor's treasury")}</h2>
        {!tr ? <p className="note">{t("Loading the Fystack treasury…")}</p> : (
          <>
            <p className="note">{tr.custody}. <a href={`${EXPERT}/account/${tr.address}`} target="_blank" rel="noreferrer">{tr.address.slice(0, 6)}…{tr.address.slice(-4)}</a></p>
            <ul className="checks">
              {tr.balances.map((b) => <li key={b.asset}><b>{b.asset}</b> {b.balance}{Number(b.onHold) > 0 ? ` (${b.onHold} ${t("held for refills awaiting approval")})` : ""}</li>)}
            </ul>
            {tr.policies.map((p) => (
              <div key={p.name} className="mt"><b>{t("Policy")}: {p.name}</b> · {p.status}
                {p.rules && <ul className="checks">{p.rules.map((r) => <li key={r}>{r}</li>)}</ul>}
              </div>
            ))}
            <h3 className="mt">{t("Last movements")}</h3>
            <ul className="checks">
              {tr.recent.slice(0, 6).map((x) => <li key={x.hash + x.direction}>{x.direction === "in" ? "↓" : "↑"} {x.amount} {x.asset} · {x.status} <a href={`${EXPERT}/tx/${x.hash}`} target="_blank" rel="noreferrer">tx</a></li>)}
            </ul>
            <h3 className="mt">{t("Gaian reference rates (per USDC)")}</h3>
            <p className="note">{Object.entries(tr.gaianRates).map(([, r]) => `${r.rate.toLocaleString()} ${r.fiat}`).join(" · ")}</p>
          </>
        )}
      </div>
    </div>
  );
}

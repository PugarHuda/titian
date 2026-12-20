"use client";
// Checks a reputation attestation from /api/attest in the browser: the signer must be the
// SIGNING_KEY in this anchor's stellar.toml, the ed25519 signature must cover the exact payload,
// and the copy must not be past valid_until.
import { useState } from "react";
import { Keypair } from "@stellar/stellar-sdk";
import { useT } from "./Lang";

type Att = { payload: string; signer: string; signature: string };

export function AttestCheck() {
  const t = useT();
  const [acct, setAcct] = useState("");
  const [text, setText] = useState("");
  const [out, setOut] = useState<{ ok: boolean; lines: string[] } | null>(null);

  async function check(raw: string) {
    try {
      const a = JSON.parse(raw) as Att;
      const toml = await fetch("/.well-known/stellar.toml").then((r) => r.text());
      const key = toml.match(/SIGNING_KEY\s*=\s*"([^"]+)"/)?.[1];
      const sigOk = Keypair.fromPublicKey(a.signer).verify(new TextEncoder().encode(a.payload) as unknown as Buffer, Uint8Array.from(atob(a.signature), (c) => c.charCodeAt(0)) as unknown as Buffer);
      const p = JSON.parse(a.payload) as { account: string; valid_until?: number; as_seller: { fills: number; volume_usdc: number; disputes_lost: number }; as_buyer: { fills: number; strikes: number } };
      const fresh = !p.valid_until || p.valid_until * 1000 > Date.now();
      const ok = a.signer === key && sigOk && fresh;
      setOut({ ok, lines: [
        `${a.signer === key ? "✓" : "✗"} ${t("signer is this anchor's SIGNING_KEY (stellar.toml)")}`,
        `${sigOk ? "✓" : "✗"} ${t("ed25519 signature covers the payload")}`,
        `${fresh ? "✓" : "✗"} ${p.valid_until ? t("valid until {d} UTC", { d: new Date(p.valid_until * 1000).toISOString().slice(0, 16).replace("T", " ") }) : t("no expiry")}`,
        `• ${t("{a}…: {s} sales ({v} USDC, {d} disputes lost), {b} purchases, {k} strikes", { a: p.account.slice(0, 6), s: p.as_seller.fills, v: p.as_seller.volume_usdc, d: p.as_seller.disputes_lost, b: p.as_buyer.fills, k: p.as_buyer.strikes })}`,
      ] });
    } catch (e) {
      setOut({ ok: false, lines: [`✗ ${t("not an attestation: {e}", { e: (e as Error).message })}`] });
    }
  }

  async function fetchOne() {
    const r = await fetch(`/api/attest?a=${acct.trim()}`).then((x) => x.text());
    setText(r);
    check(r);
  }

  return (
    <section className="panel mt">
      <h2 suppressHydrationWarning data-i18n="">Check a reputation attestation</h2>
      <p className="muted" suppressHydrationWarning data-i18n="attestLede">
        Another app can trust an account&apos;s Titian record without reading Soroban: /api/attest returns it signed by the anchor&apos;s
        SEP-1 SIGNING_KEY. Fetch one, or paste one you were given, and your browser checks it.
      </p>
      <div className="mt" style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <input style={{ flex: "1 1 260px" }} aria-label="Stellar account" placeholder={t("G… account")} value={acct} onChange={(e) => setAcct(e.target.value)} />
        <button type="button" className="btn ghost" onClick={fetchOne} disabled={!/^G[A-Z2-7]{55}$/.test(acct.trim())}>{t("Fetch and check")}</button>
      </div>
      <textarea style={{ width: "100%" }} aria-label="Attestation JSON" className="mt" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder='{"payload":"…","signer":"G…","signature":"…"}' />
      <button type="button" className="btn light mt" onClick={() => check(text)} disabled={!text.trim()}>{t("Check pasted attestation")}</button>
      {out && <ul className={`checks mt ${out.ok ? "" : "bad"}`}>{out.lines.map((l) => <li key={l} className={l.startsWith("✗") ? "no" : l.startsWith("✓") ? "yes" : undefined}>{l.replace(/^[✓✗] /, "")}</li>)}</ul>}
    </section>
  );
}

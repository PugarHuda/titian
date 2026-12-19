"use client";
// A seller opens a Trustless Work escrow for one large order from their own wallet: the wallet
// signs the deploy and the funding (built by the Trustless Work API), then registers the
// bank-transfer terms on the Titian contract. The buyer gets a link to prove and release.
import { useState } from "react";
import { EXPERT } from "@/lib/config";
import { walletClient } from "@/lib/ramp";
import { signWith } from "@/lib/wallet";

type Mine = { id: number; currency: string; price: number; expires: number };

async function api(body: object) {
  const r = await fetch("/api/escrow", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({ error: "no response" }));
  if (!r.ok) throw new Error(j.error ?? "failed");
  return j;
}

export function SellerEscrow({ addr, offers }: { addr: string; offers: Mine[] }) {
  const own = offers.filter((o) => o.expires === 0);
  const [offerId, setOfferId] = useState(own[0]?.id ?? -1);
  const [buyer, setBuyer] = useState("");
  const [usdc, setUsdc] = useState("500");
  const [payee, setPayee] = useState("");
  const [busy, setBusy] = useState("");
  const [err, setErr] = useState("");
  const [link, setLink] = useState<{ escrow: string; txs: string[] } | null>(null);
  if (own.length === 0) return null;

  const signSubmit = async (xdr: string) => (await api({ action: "submit", signedXdr: (await signWith(addr, xdr)).signedTxXdr }));

  async function open() {
    setErr(""); setLink(null);
    try {
      setBusy("Building the escrow…");
      const d = await api({ action: "build-deploy", seller: addr, buyer: buyer.trim(), usdc: Number(usdc), offerId, payee: payee.trim() });
      setBusy("Sign the deploy in your wallet…");
      const dep = await signSubmit(d.xdr);
      if (!dep.contractId) throw new Error("Trustless Work did not return the escrow id");
      setBusy("Sign the funding in your wallet…");
      const f = await api({ action: "build-fund", contractId: dep.contractId, seller: addr, usdc: Number(usdc) });
      const fund = await signSubmit(f.xdr);
      setBusy("Sign the terms on Titian…");
      const c = await walletClient(addr, (x) => signWith(addr, x));
      const reg = await c.register_escrow({
        seller: addr, escrow: dep.contractId, provider: d.provider, payee_hash: Buffer.from(d.payeeHash, "hex"), currency: d.currency, fiat_due: BigInt(d.fiatDue),
      });
      const sent = await reg.signAndSend();
      setLink({ escrow: dep.contractId, txs: [dep.hash, fund.hash, sent.sendTransactionResponse?.hash ?? ""] });
    } catch (e) { setErr((e as Error).message); }
    setBusy("");
  }

  const url = link && `${location.origin}/escrow/${link.escrow}?seller=${addr}`;
  return (
    <details className="tamper escrow mt">
      <summary>Large order for one buyer: Trustless Work escrow</summary>
      <p className="note">
        For a trade bigger than your offer allows. Your wallet deploys and funds a Trustless Work escrow with the buyer as receiver;
        Titian&apos;s anchor approves and releases it only after the Titian contract has checked the buyer&apos;s bank transfer.
        The rail, price and payee come from the offer you pick.
      </p>
      <div className="field"><label htmlFor="se-o">Terms from offer</label>
        <select id="se-o" value={offerId} onChange={(e) => setOfferId(Number(e.target.value))}>
          {own.map((o) => <option key={o.id} value={o.id}>#{o.id}: {o.price.toFixed(4)} {o.currency} per USDC</option>)}
        </select>
      </div>
      <div className="field"><label htmlFor="se-b">Buyer&apos;s Stellar account</label><input id="se-b" value={buyer} placeholder="G…" onChange={(e) => setBuyer(e.target.value)} /></div>
      <div className="field"><label htmlFor="se-u">USDC</label><input id="se-u" type="number" min={1} value={usdc} onChange={(e) => setUsdc(e.target.value)} /></div>
      <div className="field"><label htmlFor="se-p">Your payee, as listed on that offer</label><input id="se-p" value={payee} placeholder="IBAN or Pix key" onChange={(e) => setPayee(e.target.value)} /></div>
      <button type="button" className="btn light wide mt" disabled={!!busy || !buyer || !payee} onClick={open}>{busy || "Open the escrow"}</button>
      {link && url && (
        <p className="ok" role="status">
          Escrow funded ({link.txs.map((h, k) => <a key={h} href={`${EXPERT}/tx/${h}`} target="_blank" rel="noreferrer">{["deploy", "fund", "terms"][k]} </a>)}).
          Send the buyer this link: <a href={url}>{url}</a>
        </p>
      )}
      {err && <p className="err" role="alert">{err}</p>}
    </details>
  );
}

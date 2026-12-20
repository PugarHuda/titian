"use client";

import { useState } from "react";
import { keccak256, toUtf8Bytes, verifyMessage } from "ethers";
import { readClient } from "@/lib/ramp";

type Claim = { provider: string; parameters: string; context: string; owner: string; timestampS: number; epoch: number };
type Check = { ok: boolean; text: string };

/** Accepts the shapes in circulation: Titian's saved proofs ({claim, signature}), the flat test
 *  fixtures, and the Reclaim SDK's ({claimData, signatures}). */
function parse(raw: string): { claim: Claim; signatures: string[] } {
  const j = JSON.parse(raw);
  const claim = j.claim ?? j.claimData ?? j;
  // saved proofs keep bare hex; ethers wants 0x
  const signatures = ((j.signatures ?? (j.signature ? [j.signature] : [])) as string[]).map((s) => (s.startsWith("0x") ? s : `0x${s}`));
  for (const k of ["provider", "parameters", "context", "owner", "timestampS", "epoch"]) {
    if (claim[k] === undefined) throw new Error(`the claim has no "${k}"`);
  }
  if (!signatures.length) throw new Error("no signature found");
  return { claim, signatures };
}

export function Verify() {
  const [raw, setRaw] = useState("");
  const [checks, setChecks] = useState<Check[] | null>(null);
  const [fields, setFields] = useState<Record<string, string> | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(text = raw) {
    setBusy(true); setChecks(null); setFields(null);
    const out: Check[] = [];
    try {
      const { claim, signatures } = parse(text);
      // the same bytes the contract hashes: provider \n parameters \n context
      const identifier = keccak256(toUtf8Bytes(`${claim.provider}\n${claim.parameters}\n${claim.context}`)).toLowerCase();
      const message = `${identifier}\n${claim.owner.toLowerCase()}\n${claim.timestampS}\n${claim.epoch}`;
      const signers = signatures.map((s) => verifyMessage(message, s).toLowerCase());
      out.push({ ok: true, text: `Claim hash rebuilt: ${identifier.slice(0, 18)}…` });
      out.push({ ok: true, text: `Signed by ${signers.join(", ")} (EIP-191, secp256k1)` });
      const ctx = JSON.parse(claim.context);
      setFields({ order: ctx.contextMessage, ...ctx.extractedParameters, providerHash: ctx.providerHash });
      // which rail registered on the contract trusts this signer and this recipe?
      const c = await readClient();
      let matched = "";
      for (const name of ["paypal", "demo", "wise", "revolut"]) {
        const spec = await c.provider({ name }).then((r) => r.result).catch(() => null);
        if (!spec?.attestors) continue;
        const atts = spec.attestors.map((a: Buffer) => "0x" + Buffer.from(a).toString("hex"));
        const hash = Buffer.from(spec.provider_hash).toString("utf8").toLowerCase();
        if (signers.every((s) => atts.includes(s)) && hash === String(ctx.providerHash).toLowerCase()) matched = name;
      }
      out.push(matched
        ? { ok: true, text: `Signer and recipe match the "${matched}" rail registered on the Titian contract` }
        : { ok: false, text: "No rail on the Titian contract trusts this signer with this recipe: the contract would refuse it" });
      out.push(ctx.contextMessage
        ? { ok: true, text: `Bound to order #${ctx.contextMessage} on the contract it was made for: it cannot settle any other order` }
        : { ok: false, text: "No order id in the claim: the contract would refuse it" });
    } catch (e) {
      out.push({ ok: false, text: (e as Error).message });
    }
    setChecks(out);
    setBusy(false);
  }

  async function example() {
    const t = await (await fetch("/proofs/paypal.json")).text();
    setRaw(t);
    run(t);
  }

  return (
    <div className="two">
      <section className="panel">
        <label htmlFor="claim" style={{ display: "block", marginBottom: 8 }}>Reclaim claim (JSON)</label>
        <textarea id="claim" rows={10} style={{ display: "block", width: "100%", boxSizing: "border-box", font: "12px/1.4 ui-monospace, Consolas, monospace" }} value={raw} onChange={(e) => setRaw(e.target.value)} placeholder='{"claim": {"provider": "http", "parameters": "…", "context": "…", …}, "signature": "0x…"}' />
        <div className="actions">
          <button className="btn light" disabled={busy || !raw.trim()} onClick={() => run()}>{busy ? "Checking…" : "Verify"}</button>
          <button className="btn ghost" disabled={busy} onClick={example}>Try the real PayPal proof</button>
        </div>
        <p className="note">The example is the PayPal sandbox payment that settled order #7 on contract v1.3.1, the app&apos;s contract until 2026-12-20; the v1.4 contract trusts the same PayPal rail.</p>
        {checks && (
          <ul className="checks" role="status">
            {checks.map((c, k) => <li key={k} className={c.ok ? "yes" : "no"}>{c.text}</li>)}
          </ul>
        )}
      </section>
      <section className="panel light">
        <h2>What the attestor signed</h2>
        {!fields && <p className="sub">The claim&apos;s fields appear here.</p>}
        {fields && (
          <table className="kv" style={{ fontSize: "0.85rem", wordBreak: "break-all" }}>
            <tbody>{Object.entries(fields).map(([k, v]) => <tr key={k}><td>{k}</td><td><code>{String(v)}</code></td></tr>)}</tbody>
          </table>
        )}
        <p className="note">
          On-chain the contract also checks the amount against the order, the payee against the seller&apos;s hashed account, the
          time against the order&apos;s creation, and that the payment id was never used before.
        </p>
      </section>
    </div>
  );
}

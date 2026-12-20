import { connection } from "next/server";
import { contract } from "@stellar/stellar-sdk";
import { PASSPHRASE, RPC_URL } from "@/lib/config";
import { gaianRates } from "@/lib/gaian";
import { stats } from "@/lib/stats";
import { treasuryReady, treasuryStatus } from "@/lib/treasury";

export const metadata = { title: "The numbers, from the chain · Titian" };

// The app moved to v1.4 on 2026-12-20; the v1.3.1 contract keeps its history (every order,
// proof and ruling until then), shown here beside the live one.
const V13 = "CDETTMV5TZLO7GS76WJ2KLQ2TEMSU77B6SVXJEO4MGWICGW5ZNLBD2SY";
// corridors the Reflector forex oracle prices on testnet; Gaian's rates fill in the rest
const REFLECTOR = ["EUR", "GBP", "BRL", "MXN", "ARS", "CHF", "CAD", "THB"];

async function v13() {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const c = (await contract.Client.from({ contractId: V13, rpcUrl: RPC_URL, networkPassphrase: PASSPHRASE })) as any;
    const t = (await c.totals()).result as { orders: number; settled: number; disputes: number };
    return { offers: Number((await c.offer_count()).result), orders: Number(t.orders), settled: Number(t.settled), disputes: Number(t.disputes) };
  } catch {
    return null;
  }
}

const f = (x: number, d = 2) => x.toLocaleString("en", { maximumFractionDigits: d });

export default async function Stats() {
  await connection();
  const [s, rates, tr, v] = await Promise.all([
    stats(),
    gaianRates().catch(() => ({} as Awaited<ReturnType<typeof gaianRates>>)),
    treasuryReady() ? treasuryStatus().catch(() => null) : null,
    v13(),
  ]);
  const res = tr ? JSON.parse(tr.reserves.payload) : null;
  const w = s.week;
  const r = s.reserves;
  return (
    <div className="page">
      <div className="page-head">
        <p className="kicker">Last 7 days, from contract events</p>
        <h1>Numbers</h1>
        <p className="lede">Every figure here is read from the escrow contract on Stellar testnet when you load the page. Nothing is self-reported.</p>
      </div>
      <div className="stat-grid">
        <div className="stat"><b>{w.settled}</b><span>orders settled, of {w.orders} opened</span></div>
        <div className="stat"><b>{f(w.volume)}</b><span>USDC released to buyers</span></div>
        <div className="stat"><b>{w.medianMinutes === null ? "–" : `${f(w.medianMinutes, 1)} min`}</b><span>median time from reserving to release</span></div>
        <div className="stat"><b>{w.settled ? `${Math.round((w.byProof / w.settled) * 100)}%` : "–"}</b><span>released by a bank proof, no human involved</span></div>
        <div className="stat"><b>{w.disputes}</b><span>disputes; {w.byPanel} decided by the panel, {f(w.slashed)} USDC of bonds slashed; {w.byClaim} released after an unanswered &quot;I paid&quot;</span></div>
        <div className="stat"><b>{w.remittances}</b><span>remittances turned into cash-out offers</span></div>
        <div className="stat"><b>{s.withdrawals.count}</b><span>SEP-24 withdrawals listed as cash-out offers (all time), {f(s.withdrawals.sold)} USDC paid out to bank accounts</span></div>
        <div className="stat"><b>{s.live.offers}</b><span>offers taking orders, from {s.live.sellers} sellers</span></div>
        <div className="stat"><b>{s.live.jurors}</b><span>staked jurors in the dispute pool</span></div>
      </div>

      <p className="note">
        Reclaim&apos;s public attestor (the PayPal rail&apos;s signer, 0x2448…9072):{" "}
        <b className={s.attestor.up ? "okmsg" : "err"}>{s.attestor.up ? `reachable, ${s.attestor.ms} ms` : "not reachable right now"}</b>.
        If it is down, proofs wait and orders expire back to the seller; no USDC moves without a valid signature.
      </p>
      <p className="note">
        Wallet compatibility: SDF&apos;s anchor test suite (<code>@stellar/anchor-tests</code>) runs against this site every 6 hours
        on SEP-1, 6, 10, 12, 24 (deposit and withdraw), 31 and 38, next to four wallet journeys played end to end: 128 of 138
        tests pass, none fail, 10 need a hand-picked transaction. Latest run:{" "}
        {s.liveChecks ? (
          <a href={s.liveChecks.url} className={s.liveChecks.ok ? "okmsg" : "err"}>
            {s.liveChecks.ok ? "passed" : "failed"}, {new Date(s.liveChecks.at).toUTCString().slice(5, 22)} UTC
          </a>
        ) : <a href="https://github.com/PugarHuda/titian/actions/workflows/live.yml">on GitHub</a>}.
      </p>
      <p className="note">
        Since this contract was deployed: {s.allTime.settled} of {s.allTime.orders} orders settled, {f(s.allTime.volume)} USDC released,
        {" "}{s.allTime.disputes} disputes. These counters live in the contract (<code>totals</code>), so they do not depend on how
        much history the RPC keeps.
      </p>

      <section className="panel mt">
        <h2>Proof of reserves</h2>
        <p className="sub">What the contract owes, offer by offer and juror by juror, against the USDC it actually holds.</p>
        <table className="reserves">
          <tbody>
            <tr><td>USDC for sale</td><td>{f(r.available, 7)}</td></tr>
            <tr><td>USDC held for open orders</td><td>{f(r.locked, 7)}</td></tr>
            <tr><td>Seller bonds</td><td>{f(r.bonds, 7)}</td></tr>
            <tr><td>Juror stakes</td><td>{f(r.stakes, 7)}</td></tr>
            <tr><td>Insurance pool (20% of fees)</td><td>{f(r.insurance, 7)}</td></tr>
            <tr><td>Appeal bonds held</td><td>{f(r.appeals, 7)}</td></tr>
            <tr className="total"><td>Owed</td><td>{f(r.owed, 7)}</td></tr>
            <tr className="total"><td>Held by the contract</td><td>{f(r.held, 7)}</td></tr>
          </tbody>
        </table>
        <p className={r.ok ? "okmsg" : "err"}>
          {r.ok ? "They match to the last stroop. The randomised test escrow_always_backs_every_offer checks the same equality after every step." : "They do not match: please report this."}
        </p>
      </section>

      {res && (
        <section className="panel mt">
          <h2>The anchor&apos;s treasury (Fystack MPC)</h2>
          <p className="sub">Cash-outs to QR codes land here first; the hot account that pays Gaian is refilled from it under a Fystack policy.</p>
          <table className="reserves">
            <tbody>
              <tr><td>Treasury, on the ledger</td><td>{f(res.assets.treasury.on_ledger, 7)}</td></tr>
              <tr><td>Treasury, per Fystack</td><td>{f(res.assets.treasury.per_fystack, 7)}</td></tr>
              <tr><td>Hot payout float</td><td>{f(res.assets.hot_float.on_ledger, 7)}</td></tr>
              <tr className="total"><td>USDC on the ledger</td><td>{f(res.assets.total_on_ledger, 7)}</td></tr>
              <tr><td>Held for sellers in their own MPC vaults ({res.liabilities.seller_vaults.length})</td><td>{f(res.liabilities.total, 7)}</td></tr>
            </tbody>
          </table>
          <p className="note">
            Signed by the anchor&apos;s key in <a href="/api/treasury">/api/treasury</a>; the refill policy is checked against Fystack&apos;s validator at{" "}
            <a href="/api/treasury?check=policy">/api/treasury?check=policy</a>.{res.assets.treasury.fystack_lag ? ` Fystack's index trails the ledger by ${f(res.assets.treasury.fystack_lag, 7)} USDC right now.` : ""}
          </p>
        </section>
      )}

      {Object.keys(rates).length > 0 && (
        <section className="panel mt">
          <h2>Local currency per USDC (Gaian)</h2>
          <p className="sub">Gaian&apos;s reference rates for the markets it pays out to. Reflector, the oracle that bounds offer prices, does not carry the ones marked new.</p>
          <table className="reserves">
            <tbody>
              {Object.entries(rates).map(([c, x]) => (
                <tr key={c}><td>{x.fiat} ({c}){REFLECTOR.includes(x.fiat) ? "" : " · new"}</td><td>{f(x.rate, 4)}</td></tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      {v && (
        <section className="panel mt">
          <h2>Before the v1.4 switch</h2>
          <p className="sub">
            Until 2026-12-20 the app ran on contract v1.3.1,{" "}
            <a href={`https://stellar.expert/explorer/testnet/contract/${V13}`}>{V13.slice(0, 6)}…{V13.slice(-4)}</a>: {v.offers} offers, {v.orders} orders,
            {" "}{v.settled} settled, {v.disputes} disputes. Its history stays on-chain; the live contract above is v1.4 (sealed juror
            votes, refundable buyer deposits, mediated splits, post-settlement hooks).
          </p>
        </section>
      )}
    </div>
  );
}

// Request-time page: live numbers on every load.
export const instant = false;

import { headers } from "next/headers";

export const metadata = { title: "Use Titian from a wallet · Titian" };

export default async function Wallets() {
  const h = await headers();
  const host = process.env.HOME_DOMAIN ?? h.get("host") ?? "titian";
  return (
    <div className="page">
      <div className="page-head">
        <p className="kicker">No Titian-specific code needed</p>
        <h1>Deposit from inside your Stellar wallet</h1>
        <p className="lede">
          Titian speaks the protocols licensed anchors use: SEP-1, 6, 10, 12, 24, 31 and 38. A wallet that supports
          anchor deposits and withdrawals can use it as is, through the interactive flow (SEP-24) or the API one (SEP-6).
        </p>
      </div>
      <div className="two">
        <section className="panel">
          <h2>Try it with the Stellar demo wallet</h2>
          <ol className="steps-list">
            <li>Open <a href="https://demo-wallet.stellar.org" target="_blank" rel="noreferrer">demo-wallet.stellar.org</a> and generate a testnet keypair (it funds it for you).</li>
            <li>Choose <strong>Add asset</strong>, enter <code>USDC</code> and home domain <code>{host}</code>, then accept the trustline.</li>
            <li>On the USDC row, choose <strong>SEP-24 deposit</strong>. The wallet signs in with SEP-10 and opens Titian.</li>
            <li>Reserve, pay with the demo bank, and watch the wallet mark the deposit completed.</li>
          </ol>
        </section>
        <section className="panel light">
          <h2>What the wallet talks to</h2>
          <ul className="steps-list">
            <li><a href="/.well-known/stellar.toml">stellar.toml</a> declares the signing key, auth endpoint, transfer and quote servers.</li>
            <li><code>/auth</code> issues and checks SEP-10 challenges.</li>
            <li><code>/sep24</code> serves info, interactive deposits and status (fee and disputes included).</li>
            <li><code>/sep38</code> gives prices and firm quotes from the cheapest live offer. A deposit started with a <code>quote_id</code> reserves that offer.</li>
            <li>No database: each deposit&apos;s status is stored in the escrow contract, so anyone can audit every deposit this anchor handled.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}

// Request-time page (reads the URL or headers).
export const instant = false;

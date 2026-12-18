import { headers } from "next/headers";

export default async function Wallets() {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "titian";
  return (
    <>
      <div className="page-head">
        <h1>Deposit from inside your Stellar wallet</h1>
        <p className="lede">
          Titian speaks the same protocol as licensed anchors (SEP-1, SEP-10, SEP-24). A wallet that supports anchor
          deposits can use it without any Titian-specific code.
        </p>
      </div>
      <div className="two">
        <section className="panel">
          <h2>Try it with the Stellar demo wallet</h2>
          <ol className="steps" style={{ marginTop: 14 }}>
            <li>Open <a href="https://demo-wallet.stellar.org" target="_blank" rel="noreferrer">demo-wallet.stellar.org</a> and generate a testnet keypair (it funds it for you).</li>
            <li>Choose <strong>Add asset</strong>, enter <code>USDC</code> and home domain <code>{host}</code>, then accept the trustline.</li>
            <li>On the USDC row, choose <strong>SEP-24 deposit</strong>. The wallet signs in with SEP-10 and opens Titian.</li>
            <li>Reserve, pay with the demo bank, and watch the wallet mark the deposit completed.</li>
          </ol>
        </section>
        <section className="panel">
          <h2>What the wallet talks to</h2>
          <ul className="steps" style={{ marginTop: 14, listStyle: "disc" }}>
            <li><a href="/.well-known/stellar.toml">stellar.toml</a> declares the signing key, auth endpoint and transfer server.</li>
            <li><code>/auth</code> issues and checks SEP-10 challenges.</li>
            <li><code>/sep24</code> serves info, interactive deposits and transaction status.</li>
            <li>No database: each deposit&apos;s status is stored in the escrow contract, so anyone can audit every deposit this anchor handled.</li>
          </ul>
        </section>
      </div>
    </>
  );
}

// Request-time page (reads the URL or headers).
export const instant = false;

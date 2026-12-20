import { headers } from "next/headers";

export const metadata = { title: "Use Titian from a wallet · Titian" };

export default async function Wallets() {
  const h = await headers();
  const host = process.env.HOME_DOMAIN ?? h.get("host") ?? "titian";
  return (
    <div className="page">
      <div className="page-head">
        <p className="kicker" suppressHydrationWarning data-i18n="">No Titian-specific code needed</p>
        <h1 suppressHydrationWarning data-i18n="">Deposit from inside your Stellar wallet</h1>
        <p className="lede" suppressHydrationWarning data-i18n="walletsLede">
          Titian speaks the protocols licensed anchors use: SEP-1, 6, 10, 12, 24, 31 and 38. A wallet that supports
          anchor deposits and withdrawals can use it as is, through the interactive flow (SEP-24) or the API one (SEP-6).
        </p>
      </div>
      <div className="two">
        <section className="panel">
          <h2 suppressHydrationWarning data-i18n="">Try it with the Stellar demo wallet</h2>
          <ol className="steps-list">
            <li><span suppressHydrationWarning data-i18n="demoStep1A">Open</span> <a href="https://demo-wallet.stellar.org" target="_blank" rel="noreferrer">demo-wallet.stellar.org</a> <span suppressHydrationWarning data-i18n="demoStep1B">and generate a testnet keypair (it funds it for you).</span></li>
            <li><span suppressHydrationWarning data-i18n="demoStep2A">Choose</span> <strong>Add asset</strong><span suppressHydrationWarning data-i18n="demoStep2B">, enter</span> <code>USDC</code> <span suppressHydrationWarning data-i18n="demoStep2C">and home domain</span> <code>{host}</code><span suppressHydrationWarning data-i18n="demoStep2D">, then accept the trustline.</span></li>
            <li><span suppressHydrationWarning data-i18n="demoStep3A">On the USDC row, choose</span> <strong>SEP-24 deposit</strong><span suppressHydrationWarning data-i18n="demoStep3B">. The wallet signs in with SEP-10 and opens Titian.</span></li>
            <li suppressHydrationWarning data-i18n="">Reserve, pay with the demo bank, and watch the wallet mark the deposit completed.</li>
          </ol>
        </section>
        <section className="panel light">
          <h2 suppressHydrationWarning data-i18n="">What the wallet talks to</h2>
          <ul className="steps-list">
            <li><a href="/.well-known/stellar.toml">stellar.toml</a> <span suppressHydrationWarning data-i18n="talkToml">declares the signing key, auth endpoint, transfer and quote servers.</span></li>
            <li><code>/auth</code> <span suppressHydrationWarning data-i18n="talkAuth">issues and checks SEP-10 challenges.</span></li>
            <li><code>/sep24</code> <span suppressHydrationWarning data-i18n="talkSep24">serves info, interactive deposits and status (fee and disputes included).</span></li>
            <li><code>/sep38</code> <span suppressHydrationWarning data-i18n="talkSep38A">gives prices and firm quotes from the cheapest live offer. A deposit started with a</span> <code>quote_id</code> <span suppressHydrationWarning data-i18n="talkSep38B">reserves that offer.</span></li>
            <li suppressHydrationWarning data-i18n="talkNoDb">No database: each deposit&apos;s status is stored in the escrow contract, so anyone can audit every deposit this anchor handled.</li>
          </ul>
        </section>
      </div>
    </div>
  );
}

// Request-time page (reads the URL or headers).
export const instant = false;

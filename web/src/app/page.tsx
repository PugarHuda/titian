import Link from "next/link";

export default function Home() {
  return (
    <>
      <section className="hero">
        <div className="frame" aria-hidden="true">
          <svg viewBox="0 0 1000 600" preserveAspectRatio="none">
            <path d="M0 0V560H110L132 598H560M700 598L730 552H952L990 598V0" />
          </svg>
        </div>
        <div className="hero-grid">
          <div className="hero-copy">
            <p className="kicker" suppressHydrationWarning data-i18n="">Peer-to-peer USDC on Stellar</p>
            <h1 suppressHydrationWarning data-i18n="">Bank transfer in, USDC out</h1>
            <p className="lede" suppressHydrationWarning data-i18n="lede">
              Sellers lock USDC in a Soroban escrow. You pay one of them from the bank app you already use, prove the
              transfer, and the contract releases your USDC. No exchange account and no anchor needed in your country.
            </p>
            <Link href="/buy" className="btn" suppressHydrationWarning data-i18n="">Open the app</Link>{" "}
            <Link href="#how" className="btn ghost" suppressHydrationWarning data-i18n="">See how it settles</Link>{" "}
            <Link href="/judge" className="btn ghost" suppressHydrationWarning data-i18n="">Judge mode: all of it in two minutes</Link>
            <div className="hero-proof">
              <div><strong>On-chain</strong>proof check: attestor signature and every field</div>
              <div><strong>SEP-24</strong>works inside any Stellar wallet that does deposits</div>
              <div><strong>Reflector</strong>prices held within 3% of the oracle rate</div>
            </div>
          </div>
          <aside className="panel launch" aria-label="How a purchase goes">
            <ol>
              <li><strong suppressHydrationWarning data-i18n="">Reserve</strong><span suppressHydrationWarning data-i18n="">Pick a seller; their USDC is locked for you for one hour.</span></li>
              <li><strong suppressHydrationWarning data-i18n="">Pay</strong><span suppressHydrationWarning data-i18n="">Send the amount from your bank or PayPal to the details shown.</span></li>
              <li><strong suppressHydrationWarning data-i18n="">Prove</strong><span suppressHydrationWarning data-i18n="">A zkTLS proof of the transfer goes to the contract, which releases the USDC.</span></li>
            </ol>
            <Link href="/buy" className="btn light" suppressHydrationWarning data-i18n="">Buy USDC</Link>
            <p className="note" suppressHydrationWarning data-i18n="">Testnet. A test wallet is made for you in one click, with 0 XLM needed.</p>
          </aside>
        </div>
      </section>

      <section className="section" id="how">
        <div className="section-head">
          <h2>Local bank transfers, settled on Stellar</h2>
          <Link href="/sell" className="btn">Sell or cash out</Link>
        </div>
        <div className="cards">
          <article className="card">
            <div className="art">
              <div className="glass">
                <div className="display">400.00 <small>USDC</small></div>
                <div style={{ fontSize: "0.8rem", opacity: 0.8 }}>locked by a seller, released only by the contract</div>
                <div className="mini-tiles"><span>Lock</span><span>Reserve</span><span>Release</span></div>
              </div>
            </div>
            <h3>Escrow on Soroban</h3>
            <p>
              A seller locks USDC and names their price. A buyer reserves part of it for an hour. Nobody, not even the
              admin, can move escrowed USDC except to that buyer or back to the seller.
            </p>
            <Link href="/sell" className="go dot">List USDC</Link>
          </article>
          <article className="card">
            <div className="art">
              <div className="rails" aria-label="Payment rails">
                <span>Demo bank</span><span className="off">Wise</span><span className="off">Revolut</span><span className="off">PIX</span>
                <span className="off">SEPA</span><span className="off">SPEI</span><span className="off">Mercado Pago</span><span className="off">UPI</span>
              </div>
            </div>
            <h3>Proof from your bank</h3>
            <p>
              Reclaim&apos;s zkTLS turns the payment page you already see into a signed record. The contract checks the
              signature with secp256k1 and reads amount, recipient, currency and payment id itself.
            </p>
            <Link href="#checks" className="go dot">What gets checked</Link>
          </article>
          <article className="card">
            <div className="art">
              <div className="protocol">
                <div><span>SEP-1</span><b>stellar.toml</b></div>
                <div><span>SEP-10</span><b>wallet sign-in</b></div>
                <div><span>SEP-24</span><b>interactive deposit</b></div>
                <div><span>SEP-38</span><b>firm quotes</b></div>
              </div>
            </div>
            <h3>Any Stellar wallet</h3>
            <p>
              Titian speaks the anchor protocols, so a wallet adds it like a licensed anchor. There is no database: every
              deposit&apos;s status lives in the contract, open to anyone to audit.
            </p>
            <Link href="/wallets" className="go dot">Try it from a wallet</Link>
          </article>
        </div>
      </section>

      <section className="section" id="checks">
        <div className="split">
          <div className="left">
            <h2>The contract reads the receipt</h2>
            <div>
              <p>
                This is the record your payment app produces, as the escrow sees it. Each highlighted field must match the
                order before a single unit of USDC moves. The seller&apos;s account is stored only as a hash.
              </p>
              <Link href="/buy" className="btn">Try a purchase</Link>
            </div>
          </div>
          <div className="slate">
            <pre className="claim" aria-label="Example payment claim">
              <div className="row"><span className="c">{"// signed by an attestor this offer trusts (pinned at listing)"}</span></div>
              <div className="row">{"{"}</div>
              <div className="row">{'  "contextMessage": '}<span className="h">{'"41"'}</span><span className="c">{"   ← order #41, nobody else can use it"}</span></div>
              <div className="row">{'  "extractedParameters": {'}</div>
              <div className="row">{'    "amount": '}<span className="h">{'"9.44"'}</span><span className="c">{"        ← at least what is due"}</span></div>
              <div className="row">{'    "currency": '}<span className="h">{'"EUR"'}</span><span className="c">{"       ← the offer's currency"}</span></div>
              <div className="row">{'    "paymentId": '}<span className="h">{'"bc5e…64d2"'}</span><span className="c">{" ← never used before"}</span></div>
              <div className="row">{'    "recipient": '}<span className="h">{'"DE89…30-00"'}</span><span className="c">{" ← keccak matches the seller"}</span></div>
              <div className="row">{'    "timestamp": '}<span className="h">{'"1797646923"'}</span><span className="c">{" ← after the order"}</span></div>
              <div className="row">{"  },"}</div>
              <div className="row">{'  "providerHash": '}<span className="h">{'"0x5b54…007e"'}</span><span className="c">{" ← this exact rail"}</span></div>
              <div className="row">{"}"}</div>
            </pre>
          </div>
        </div>
      </section>

      <section className="section" id="send">
        <div className="section-head">
          <h2>Send money home, peer to peer on both ends</h2>
        </div>
        <div className="split">
          <div className="left">
            <p>
              Pay in euros from your bank app. Instead of landing in a wallet, the USDC becomes a cash-out offer at the oracle rate in
              your name. The next buyer in Brazil pays your family by Pix to get it. Two footbridges, no licensed company in the middle,
              and the escrow holds the money the whole way.
            </p>
            <Link href="/buy" className="btn">Send to someone&apos;s bank</Link>
          </div>
          <div className="slate">
            <ol className="steps-list">
              <li>You pay 9.44 EUR to a seller in Europe and prove it.</li>
              <li>The contract turns your 9.97 USDC into a BRL offer at the Reflector rate, paying your family&apos;s Pix key.</li>
              <li>Cash-out offers at the oracle rate are the cheapest in the book, so the next BRL buyer takes them first.</li>
              <li>That buyer pays your family by Pix, proves it, and gets the USDC. Unsold USDC stays yours to take back.</li>
            </ol>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>When something goes wrong</h2>
        </div>
        <div className="grid4">
          <div>
            <h3>Rules pinned per offer</h3>
            <p>An offer keeps the attestors and threshold it was listed with. An admin change, or a stolen admin key, cannot release it.</p>
          </div>
          <div>
            <h3>Sellers post a bond</h3>
            <p>Each offer locks 5% extra. If the panel rules a seller withheld a paid order, 10% of it goes from the bond to the buyer.</p>
          </div>
          <div>
            <h3>A panel decides disputes</h3>
            <p>Either side freezes an order and adds notes on-chain. Two of three panel members must agree, and they can only pay the buyer or return the USDC.</p>
          </div>
          <div>
            <h3>Limits that grow</h3>
            <p>A new account can reserve up to 100 USDC. Each proven purchase adds 100 more, up to 1,000. Titian co-signs every order and rate-limits accounts.</p>
          </div>
        </div>
      </section>
    </>
  );
}

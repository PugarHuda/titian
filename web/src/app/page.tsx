import Link from "next/link";
import { BuyFlow } from "@/components/BuyFlow";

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
            <p className="kicker">Peer-to-peer USDC on Stellar</p>
            <h1>Bank transfer in, USDC out</h1>
            <p className="lede">
              Sellers lock USDC in a Soroban escrow. You pay one of them from the bank app you already use, prove the
              transfer, and the contract releases your USDC. No exchange account and no anchor needed in your country.
            </p>
            <Link href="#how" className="btn">See how it settles</Link>
            <div className="hero-proof">
              <div><strong>On-chain</strong>proof check: attestor signature and every field</div>
              <div><strong>SEP-24</strong>works inside any Stellar wallet that does deposits</div>
              <div><strong>Reflector</strong>prices held within 3% of the oracle rate</div>
            </div>
          </div>
          <BuyFlow hero />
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
              <Link href="#buy" className="btn">Try a purchase</Link>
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
            <h3>Seller can release</h3>
            <p>If the proof service is down, the seller confirms the money arrived and releases the USDC by hand.</p>
          </div>
          <div>
            <h3>Disputes freeze the order</h3>
            <p>Either side can freeze an order. The arbiter can only send it to the buyer or back to the seller, and a late proof still settles it.</p>
          </div>
          <div>
            <h3>Limits that grow</h3>
            <p>A new account can reserve up to 100 USDC. Each completed purchase adds 100 more, up to 1,000, so empty reservations cost the abuser.</p>
          </div>
        </div>
      </section>
    </>
  );
}

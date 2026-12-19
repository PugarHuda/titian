import type { Metadata } from "next";
import Link from "next/link";
import { LangSwitch } from "@/components/Lang";
import { Michroma, Outfit } from "next/font/google";
import { CONTRACT_ID, EXPERT } from "@/lib/config";
import "./globals.css";

const display = Michroma({ variable: "--font-display", subsets: ["latin"], weight: "400" });
const body = Outfit({ variable: "--font-body", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Titian: get USDC with the bank app you already use",
  description: "Peer-to-peer USDC on Stellar. Pay a seller by normal bank transfer, prove it with zkTLS, and a Soroban escrow releases your USDC.",
};

/** A titian is a footbridge: two rails and the planks between them. */
function Mark() {
  return (
    <svg viewBox="0 0 34 22" aria-hidden="true">
      <path d="M2 6h30M2 16h30M8 6v10M17 6v10M26 6v10" />
    </svg>
  );
}

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body>
        <header className="top">
          <Link href="/" className="brand" aria-label="Titian home">
            <Mark />
            titian
          </Link>
          <nav aria-label="Main">
            <Link href="/sell" className="dot" data-i18n="sell">Sell or cash out</Link>
            <Link href="/wallets" className="dot" data-i18n="wallets">Use from a wallet</Link>
            <Link href="/disputes" className="dot" data-i18n="disputes">Disputes</Link>
            <Link href="/receipts" className="dot" data-i18n="receipts">Receipts</Link>
            <Link href="/stats" className="dot" data-i18n="stats">Numbers</Link>
            <Link href="/#buy" className="btn" data-i18n="buy">Buy USDC</Link>
            <LangSwitch />
          </nav>
        </header>
        <main>{children}</main>
        <footer className="foot">
          <div className="foot-inner">
            <div>
              <Link href="/" className="brand" aria-label="Titian home">
                <Mark />
                titian
              </Link>
              <p>
                Stellar testnet. Escrow contract{" "}
                <a href={`${EXPERT}/contract/${CONTRACT_ID}`} target="_blank" rel="noreferrer">
                  {CONTRACT_ID.slice(0, 6)}…{CONTRACT_ID.slice(-4)}
                </a>
                . Prices checked against the Reflector oracle.
              </p>
            </div>
            <p className="display">A footbridge between your bank and Stellar</p>
          </div>
        </footer>
      </body>
    </html>
  );
}

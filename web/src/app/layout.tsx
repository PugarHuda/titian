import type { Metadata } from "next";
import Link from "next/link";
import { Atkinson_Hyperlegible, Bricolage_Grotesque } from "next/font/google";
import { CONTRACT_ID, EXPERT } from "@/lib/config";
import "./globals.css";

const display = Bricolage_Grotesque({ variable: "--font-display", subsets: ["latin"] });
const body = Atkinson_Hyperlegible({ variable: "--font-body", subsets: ["latin"], weight: ["400", "700"] });

export const metadata: Metadata = {
  title: "Titian: get USDC with the bank app you already use",
  description: "Peer-to-peer USDC on Stellar. Pay a seller by normal bank transfer, prove it with zkTLS, and a Soroban escrow releases your USDC.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${display.variable} ${body.variable}`}>
      <body>
        <header className="top">
          <Link href="/" className="brand" aria-label="Titian home">
            <svg viewBox="0 0 40 16" aria-hidden="true"><path d="M2 12h36M6 12V8M14 12V8M22 12V8M30 12V8M34 12V8M2 8h36" /></svg>
            Titian
          </Link>
          <nav>
            <Link href="/">Buy USDC</Link>
            <Link href="/sell">Sell USDC</Link>
            <Link href="/wallets">Use from a wallet</Link>
          </nav>
        </header>
        <main>{children}</main>
        <footer className="foot">
          <p>
            Running on Stellar testnet. Escrow contract{" "}
            <a href={`${EXPERT}/contract/${CONTRACT_ID}`}>{CONTRACT_ID.slice(0, 6)}…{CONTRACT_ID.slice(-4)}</a>. Prices checked against the Reflector oracle.
          </p>
        </footer>
      </body>
    </html>
  );
}

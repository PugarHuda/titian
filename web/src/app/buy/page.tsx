// The app itself: reserve USDC from a seller, pay them, prove it. The landing page only links here.
import type { Metadata } from "next";
import { BuyFlow } from "@/components/BuyFlow";

export const metadata: Metadata = { title: "Buy USDC · Titian" };

export default function Buy() {
  return (
    <div className="page">
      <div className="page-head">
        <p className="kicker" suppressHydrationWarning data-i18n="">Buy USDC</p>
        <h1 suppressHydrationWarning data-i18n="">Pay a seller, prove it, get USDC</h1>
      </div>
      <BuyFlow hero />
    </div>
  );
}

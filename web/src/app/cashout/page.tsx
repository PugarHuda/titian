// Cash out to any QR code: USDC in, a PIX or VietQR payment out, through the anchor's Fystack
// treasury and Gaian. No local buyer needed.
import { Cashout } from "@/components/Cashout";

export const metadata = { title: "Pay a QR code with USDC · Titian" };

export default function CashoutPage() {
  return (
    <div className="page">
      <div className="page-head">
        <p className="kicker" suppressHydrationWarning data-i18n="">Fystack treasury + Gaian</p>
        <h1 suppressHydrationWarning data-i18n="">Pay any QR code with your USDC</h1>
        <p className="lede" suppressHydrationWarning data-i18n="cashoutLede">
          Paste a PIX or VietQR code. Gaian reads it and prices it; you send the USDC to the anchor&apos;s treasury, a Fystack MPC wallet whose key is never in one place. The anchor then pays the QR through Gaian, and the treasury refills the anchor only as far as its written policy allows: small refills to the anchor&apos;s own account pass on their own, everything else waits for the approval group.
        </p>
      </div>
      <Cashout />
    </div>
  );
}

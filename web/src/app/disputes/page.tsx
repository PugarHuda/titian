import { Disputes } from "@/components/Disputes";
import { MedReport } from "@/components/MedReport";

export const metadata = { title: "Orders in dispute · Titian" };

export default function DisputesPage() {
  return (
    <div className="page">
      <div className="page-head">
        <p className="kicker" suppressHydrationWarning data-i18n="">Open to everyone</p>
        <h1 suppressHydrationWarning data-i18n="">Orders in dispute</h1>
        <p className="lede" suppressHydrationWarning data-i18n="disputesLede">
          A panel votes on each frozen order: it can send the USDC to the buyer or back to the seller, nowhere else. The seller
          can still release it, and a valid proof still settles it.
        </p>
      </div>
      <Disputes />
      <MedReport />
    </div>
  );
}

import { Disputes } from "@/components/Disputes";

export default function DisputesPage() {
  return (
    <div className="page">
      <div className="page-head">
        <p className="kicker">Open to everyone</p>
        <h1>Orders in dispute</h1>
        <p className="lede">
          A panel votes on each frozen order: it can send the USDC to the buyer or back to the seller, nowhere else. The seller
          can still release it, and a valid proof still settles it.
        </p>
      </div>
      <Disputes />
    </div>
  );
}

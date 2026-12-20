import { AttestCheck } from "@/components/AttestCheck";
import { Verify } from "@/components/Verify";

export const metadata = { title: "Verify a proof · Titian" };

export default function VerifyPage() {
  return (
    <div className="page">
      <div className="page-head">
        <p className="kicker" suppressHydrationWarning data-i18n="">Check it yourself</p>
        <h1 suppressHydrationWarning data-i18n="">Verify a payment proof</h1>
        <p className="lede" suppressHydrationWarning data-i18n="verifyLede">
          Paste a Reclaim claim and your browser runs the checks the contract runs before it releases USDC. It rebuilds the claim
          hash, recovers the attestor from its signature, and compares both with the rail registered on-chain. Nothing is sent to
          Titian&apos;s server.
        </p>
      </div>
      <Verify />
      <AttestCheck />
    </div>
  );
}

import { JudgeTour } from "@/components/JudgeTour";

export const metadata = { title: "Judge mode · Titian" };

export default function Judge() {
  return (
    <div className="page">
      <div className="page-head">
        <p className="kicker">Judge mode</p>
        <h1>The whole product in two minutes</h1>
        <p className="lede">
          One button plays a new user on Stellar testnet: a wallet buys USDC by proving a bank transfer, tries five ways to
          cheat the contract, opens a dispute on a second order, and cashes out through SEP-6. Every step calls the same
          public endpoints a wallet uses, and links what it did on-chain.
        </p>
      </div>
      <JudgeTour />
      <p className="note mt">
        Then: <a href="/verify">re-check a proof in your browser</a>, <a href="/stats">proof of reserves</a>,{" "}
        <a href="/disputes">the dispute you just opened</a>, and the{" "}
        <a href="https://github.com/PugarHuda/titian/actions/workflows/live.yml">anchor test suite run every 6 hours</a>.
      </p>
    </div>
  );
}

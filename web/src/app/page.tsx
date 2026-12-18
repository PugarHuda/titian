import { BuyFlow } from "@/components/BuyFlow";

export default function Home() {
  return (
    <div className="hero">
      <div>
        <h1>Get USDC with the bank app you already use</h1>
        <p className="lede">
          Sellers lock USDC in a Soroban escrow. You pay one of them with a normal bank transfer, prove the transfer
          happened, and the contract releases your USDC. No exchange account, and no anchor needed in your country.
        </p>
        <ul className="facts">
          <li>
            <strong>The contract reads the receipt, not a person</strong>
            A zkTLS proof from your payment app shows amount, recipient and currency. The escrow verifies the attestor
            signature and every field on-chain before it pays.
          </li>
          <li>
            <strong>Works inside any Stellar wallet</strong>
            Titian is a SEP-24 anchor. Wallets that support deposits can open it like any licensed anchor, but the
            liquidity comes from people.
          </li>
          <li>
            <strong>Fair price, enforced</strong>
            An offer more than 3% away from the Reflector exchange rate cannot be created or bought from.
          </li>
        </ul>
      </div>
      <BuyFlow />
    </div>
  );
}

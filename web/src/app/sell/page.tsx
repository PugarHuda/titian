import { SellForm } from "@/components/SellForm";

export default function Sell() {
  return (
    <>
      <div className="page-head">
        <h1>Sell USDC for local currency</h1>
        <p className="lede">
          Lock USDC in the escrow and say where you want to be paid. Buyers pay you directly; the contract only releases
          USDC after it verifies proof that your account received the money.
        </p>
      </div>
      <SellForm />
    </>
  );
}

// SEP-24 interactive withdrawal, opened by a wallet: a cash-out offer from the signed-in account.
import { verifyJwt } from "@/lib/anchor";
import { SellForm } from "@/components/SellForm";

export default async function Withdraw({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" ? sp.token : "";
  const claims = verifyJwt<{ txid?: string; kind?: string }>(token);
  if (!claims?.txid || claims.kind !== "withdrawal") {
    return (
      <div className="page">
        <div className="page-head">
          <h1>This withdrawal link has expired</h1>
          <p className="lede">Start the withdrawal again from your wallet to get a fresh link.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="page">
      <div className="page-head">
        <p className="kicker">Withdraw USDC</p>
        <h1>Cash out to your bank</h1>
        <p className="lede">
          Your USDC becomes a cash-out offer in the escrow. A local buyer pays your account, proves the transfer, and
          takes the USDC; until then you can take it back. Your wallet shows the progress.
        </p>
      </div>
      <SellForm withdraw={{ token, account: claims.sub, amount: typeof sp.amount === "string" ? sp.amount : undefined }} />
    </div>
  );
}

// rendered per request: the token is in the query
export const instant = false;

// SEP-24 interactive deposit page, opened by a wallet inside a popup or webview.
import { verifyJwt } from "@/lib/anchor";
import { BuyFlow } from "@/components/BuyFlow";

export const metadata = { title: "Deposit (SEP-24) · Titian" };

export default async function Deposit({ searchParams }: PageProps<"/deposit">) {
  const sp = await searchParams;
  const token = typeof sp.token === "string" ? sp.token : "";
  const claims = verifyJwt<{ txid: string }>(token);
  if (!claims?.txid) {
    return (
      <div className="page">
        <div className="page-head">
          <h1>This deposit link has expired</h1>
          <p className="lede">Start the deposit again from your wallet to get a fresh link.</p>
        </div>
      </div>
    );
  }
  return (
    <div className="page">
      <BuyFlow
        token={token}
        account={claims.sub}
        presetAmount={typeof sp.amount === "string" ? sp.amount : undefined}
        presetOffer={typeof sp.offer === "string" ? Number(sp.offer) : undefined}
      />
    </div>
  );
}

// Request-time page (reads the URL or headers).
export const instant = false;

import { sep24Transaction } from "@/lib/anchor";


const LABEL: Record<string, string> = {
  incomplete: "Not started: no USDC has been reserved yet",
  pending_user_transfer_start: "Waiting for your bank transfer and its proof",
  completed: "Completed: the USDC was released to your wallet",
  expired: "Expired: the reservation ran out and the USDC went back to the seller",
};

export default async function Tx({ params }: PageProps<"/tx/[id]">) {
  const { id } = await params;
  if (!/^[a-z0-9]+-[0-9a-f]{12}-[0-9a-f]{16}$/.test(id)) return <div className="page-head"><h1>Unknown deposit</h1></div>;
  const t = await sep24Transaction(id, "");
  return (
    <div className="page-head">
      <h1>Deposit {id.split("-")[1]}</h1>
      <p className="lede">{LABEL[t.status] ?? t.status}</p>
      {"amount_out" in t && <p>{t.amount_in} paid, {t.amount_out} USDC delivered. {t.message}.</p>}
      <p className="muted small">Started {new Date(t.started_at).toUTCString()}.</p>
    </div>
  );
}

// Request-time page (reads the URL or headers).
export const instant = false;

import { sep24Transaction } from "@/lib/anchor";

const LABEL: Record<string, string> = {
  incomplete: "Not started: no USDC has been reserved yet.",
  pending_user_transfer_start: "Waiting for your bank transfer and its proof.",
  on_hold: "In dispute: the arbiter will send the USDC to you or back to the seller.",
  completed: "Completed: the USDC was released to your wallet.",
  expired: "Expired: the reservation ran out and the USDC went back to the seller.",
};

export default async function Tx({ params }: PageProps<"/tx/[id]">) {
  const { id } = await params;
  if (!/^[a-z0-9]+-[0-9a-f]{12}-[0-9a-f]{16}$/.test(id)) {
    return <div className="page"><div className="page-head"><h1>Unknown deposit</h1></div></div>;
  }
  const t = await sep24Transaction(id, "");
  return (
    <div className="page">
      <section className="panel centered">
        <p className="sub">Deposit {id.split("-")[1]}</p>
        <div className="status-big">{t.status.replaceAll("_", " ")}</div>
        <p>{LABEL[t.status] ?? t.status}</p>
        {"amount_out" in t && (
          <ul className="checks">
            <li>{t.amount_in} paid</li>
            <li>{t.amount_out} USDC delivered, fee {t.amount_fee} USDC</li>
            <li>{t.message}</li>
          </ul>
        )}
        <p className="note">Started {new Date(t.started_at).toUTCString()}.</p>
      </section>
    </div>
  );
}

// Request-time page (reads the URL or headers).
export const instant = false;

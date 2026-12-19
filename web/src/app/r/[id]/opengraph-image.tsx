// The link preview a sender shares with family: who is paying out, how much, and whether it is done.
import { ImageResponse } from "next/og";
import { readClient } from "@/lib/ramp";

export const alt = "Titian remittance status";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default async function Image({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const m = /^(o?)(\d{1,9})$/.exec(id);
  const c = await readClient();
  let line = "Following a remittance on Stellar";
  let big = "Remittance";
  try {
    const offerId = m?.[1] === "o" ? BigInt(m[2]) : m ? (await c.onward_offer({ intent_id: BigInt(m[2]) })).result : null;
    if (offerId != null) {
      const o = (await c.offer({ offer_id: offerId })).result;
      const usdc = Number(o.sold + o.available + o.locked) / 1e7;
      big = `${usdc.toFixed(2)} USDC to ${o.currency}`;
      line = o.closed && o.sold === 0n ? "Refunded to the sender" : o.available === 0n && o.locked === 0n ? "Paid out" : o.locked > 0n ? "A buyer is paying the recipient now" : "Waiting for a local buyer";
    }
  } catch {
    // unknown id: the generic card
  }
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#151716", padding: 72, color: "#f1f2ef" }}>
        <div style={{ fontSize: 36, display: "flex" }}>Titian remittance</div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 84, lineHeight: 1.05 }}>{big}</div>
          <div style={{ fontSize: 40, color: "#ff7a3d", marginTop: 24 }}>{line}</div>
        </div>
        <div style={{ fontSize: 26, color: "#9ba19f", display: "flex" }}>Settled by a Soroban escrow against bank-transfer proofs</div>
      </div>
    ),
    size,
  );
}

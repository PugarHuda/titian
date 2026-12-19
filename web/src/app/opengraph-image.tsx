import { ImageResponse } from "next/og";

export const alt = "Titian: get USDC with the bank app you already use";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", background: "#d5dbdc", padding: 72, color: "#151716" }}>
        <div style={{ fontSize: 40, display: "flex" }}>Titian</div>
        <div style={{ display: "flex", flexDirection: "column" }}>
          <div style={{ fontSize: 76, lineHeight: 1.05, maxWidth: 950 }}>Get USDC with the bank app you already use</div>
          <div style={{ fontSize: 30, color: "#4d5554", marginTop: 24, maxWidth: 950 }}>
            Pay a seller by bank transfer, prove it with zkTLS, and a Soroban escrow on Stellar releases your USDC.
          </div>
        </div>
        <div style={{ height: 12, width: 220, background: "#ff7a3d", display: "flex" }} />
      </div>
    ),
    size,
  );
}

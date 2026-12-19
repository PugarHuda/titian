"use client";
// Hashes a receipt (PDF, screenshot) in the browser: only its sha256 goes on-chain, the file
// stays with its owner, who shows it to the panel if asked; the hash proves it was not edited later.
export function ReceiptHash({ onHash }: { onHash: (line: string) => void }) {
  return (
    <label className="k receipt-hash">
      Or attach a receipt to fingerprint it:{" "}
      <input type="file" onChange={async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        const h = [...new Uint8Array(await crypto.subtle.digest("SHA-256", await f.arrayBuffer()))].map((b) => b.toString(16).padStart(2, "0")).join("");
        onHash(`receipt ${f.name.slice(0, 60)} sha256:${h}`);
      }} />
    </label>
  );
}

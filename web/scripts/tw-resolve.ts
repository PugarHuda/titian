// Settles a frozen Trustless Work escrow through the Titian contract, its dispute resolver:
// a transfer proven on Titian sends it to the buyer, otherwise (after 24 h) to the seller.
// Permissionless: any key can pay the fee; this one uses the anchor's.
//   node scripts/tw-resolve.ts <escrow C…>
import fs from "node:fs";
for (const l of fs.readFileSync(new URL("../../.secrets.env", import.meta.url), "utf8").trim().split("\n")) { const [k, v] = l.split(/=(.*)/s); process.env[k] ??= v; }
const { escrowState } = await import("../src/lib/tw.ts");
const { resolveByContract } = await import("../src/lib/escrow.ts");
const escrow = process.argv[2];
const st = await escrowState(escrow);
if (!st?.flags?.disputed) throw new Error("this escrow is not frozen");
console.log(`resolved ${escrow}: ${await resolveByContract(st.signer, escrow)}`);

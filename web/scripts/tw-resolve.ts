// Titian arbiter: resolves a frozen Trustless Work escrow. A transfer proven on the Titian
// contract (even after the freeze) sends it to the buyer; otherwise it goes back to the seller.
//   node scripts/tw-resolve.ts <escrow C…>
import fs from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
for (const l of fs.readFileSync(new URL("../../.secrets.env", import.meta.url), "utf8").trim().split("\n")) { const [k, v] = l.split(/=(.*)/s); process.env[k] ??= v; }
const { escrowState, resolveEscrow } = await import("../src/lib/tw.ts");
const { readClient } = await import("../src/lib/ramp.ts");
const escrow = process.argv[2];
const st = await escrowState(escrow);
if (!st?.flags?.disputed) throw new Error("this escrow is not frozen");
const terms = (await (await readClient()).escrow({ seller: st.signer, escrow })).result;
const toBuyer = !!terms?.paid;
const to = toBuyer ? st.roles.receiver : st.signer;
const r = await resolveEscrow(escrow, Keypair.fromSecret(process.env.ADMIN_SECRET!), to, Number(st.balance));
console.log(`resolved ${escrow}: ${st.balance} USDC to the ${toBuyer ? "buyer (transfer proven)" : "seller (never proven)"} ${to}: ${r.hash}`);

// A panel member's vote from the command line: node scripts/vote.ts <intent> <buyer|seller> <ADMIN_SECRET|ARB1_SECRET|ARB2_SECRET>
import fs from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
for (const l of fs.readFileSync(new URL("../../.secrets.env", import.meta.url), "utf8").trim().split("\n")) {
  const [k, v] = l.split(/=(.*)/s);
  process.env[k] = v;
}
const { keyClient } = await import("../src/lib/ramp.ts");
const [intent, side, who] = process.argv.slice(2);
const secret = process.env[who]!;
const c = await keyClient(secret);
const r = await (await c.vote({ arbiter: Keypair.fromSecret(secret).publicKey(), intent_id: BigInt(intent), to_buyer: side === "buyer" })).signAndSend();
console.log(`${who} voted ${side} on #${intent}:`, r.sendTransactionResponse?.hash);

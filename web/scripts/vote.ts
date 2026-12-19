// Panel votes from the command line, with the keys in .secrets.env.
// usage: node scripts/vote.ts <order> <buyer|seller> [how many votes, default 1]
// Each vote comes from the next member of that dispute's drawn panel who has not voted yet.
import fs from "node:fs";
import { Keypair } from "@stellar/stellar-sdk";
for (const l of fs.readFileSync(new URL("../../.secrets.env", import.meta.url), "utf8").trim().split("\n")) {
  const [k, v] = l.split(/=(.*)/s);
  process.env[k] = v;
}
const { keyClient, readClient } = await import("../src/lib/ramp.ts");
const [intent, side, n = "1"] = process.argv.slice(2);
const id = BigInt(intent);
const r = await readClient();
const panel: string[] = (await r.panel({ intent_id: id })).result;
const v = (await r.votes({ intent_id: id })).result;
const voted = new Set([...v.buyer, ...v.seller]);
const keys = Object.keys(process.env).filter((k) => k.endsWith("_SECRET")).map((k) => ({ k, kp: Keypair.fromSecret(process.env[k]!) }));
let left = Number(n);
for (const m of panel) {
  const key = keys.find((x) => x.kp.publicKey() === m);
  if (!key || voted.has(m) || left === 0) continue;
  const c = await keyClient(key.kp.secret());
  const res = await (await c.vote({ arbiter: m, intent_id: id, to_buyer: side === "buyer" })).signAndSend();
  console.log(`${key.k} (${m.slice(0, 4)}…) voted ${side} on #${intent}:`, res.sendTransactionResponse?.hash);
  left--;
}
if (left > 0) console.log(`no more panel members whose keys are here: ${panel.join(", ")}`);

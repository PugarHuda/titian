// One key per job. Each is its own env var in production, so leaking one (say the JWT/MAC
// key) does not expose sealed payees or the relayer. Locally, missing ones are derived from
// ANCHOR_SECRET with a label, which keeps a dev setup to one variable.
import { createHash } from "node:crypto";

export function secretFor(name: "MAC" | "SEAL"): Buffer {
  const own = process.env[`TITIAN_${name}_KEY`];
  if (own) return createHash("sha256").update(own).digest();
  const root = process.env.ANCHOR_SECRET;
  if (!root) throw new Error(`TITIAN_${name}_KEY or ANCHOR_SECRET must be set`);
  return createHash("sha256").update(`titian-${name.toLowerCase()}|${root}`).digest();
}

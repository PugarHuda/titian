// Seller payment details stay off-chain in the clear. The offer stores keccak256(payee),
// which the contract matches against the proof, plus the payee sealed with AES-256-GCM under
// a key only this anchor holds. The anchor opens it only for a buyer with an open order.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { keccak256, toUtf8Bytes } from "ethers";

const key = () => {
  const s = process.env.ANCHOR_SECRET;
  if (!s) throw new Error("ANCHOR_SECRET not set");
  return createHash("sha256").update("titian-seal|" + s).digest();
};

export const payeeHash = (payee: string) => Buffer.from(keccak256(toUtf8Bytes(payee)).slice(2), "hex");

export function sealPayee(payee: string): { hash: Buffer; box: Buffer } {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(payee, "utf8"), c.final()]);
  return { hash: payeeHash(payee), box: Buffer.concat([iv, c.getAuthTag(), ct]) };
}

/** Opens a sealed payee, and checks it against the hash the contract will enforce. */
export function openPayee(box: Buffer | Uint8Array, hash: Buffer | Uint8Array): string | null {
  try {
    const b = Buffer.from(box);
    const d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    const p = Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
    return payeeHash(p).equals(Buffer.from(hash)) ? p : null;
  } catch {
    return null;
  }
}

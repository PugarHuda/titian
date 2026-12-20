// Seller payment details stay off-chain in the clear. The offer stores keccak256(payee),
// which the contract matches against the proof, plus the payee sealed with AES-256-GCM under
// a key only this anchor holds. The anchor opens it only for a buyer with an open order.
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { keccak256, toUtf8Bytes } from "ethers";
import { secretFor } from "./secrets.ts";

const key = () => secretFor("SEAL");

export const payeeHash = (payee: string) => Buffer.from(keccak256(toUtf8Bytes(payee)).slice(2), "hex");

/** `ref`, if given, is a SEP-24 withdrawal id sealed alongside the payee, so the anchor can find
 * the offer that a withdrawal became without storing anything. */
export function sealPayee(payee: string, ref?: string): { hash: Buffer; box: Buffer } {
  if (payee.includes("\n")) throw new Error("the payee cannot contain a line break");
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(ref ? `${payee}\n${ref}` : payee, "utf8"), c.final()]);
  return { hash: payeeHash(payee), box: Buffer.concat([iv, c.getAuthTag(), ct]) };
}

/** Opens a box: the payee, and the withdrawal id sealed with it, if any. */
export function openBox(box: Buffer | Uint8Array): { payee: string; ref?: string } | null {
  try {
    const b = Buffer.from(box);
    const d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
    d.setAuthTag(b.subarray(12, 28));
    const [payee, ref] = Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8").split("\n");
    return { payee, ref };
  } catch {
    return null;
  }
}

/** Opens a sealed payee, and checks it against the hash the contract will enforce. */
export function openPayee(box: Buffer | Uint8Array, hash: Buffer | Uint8Array): string | null {
  const o = openBox(box);
  return o && payeeHash(o.payee).equals(Buffer.from(hash)) ? o.payee : null;
}

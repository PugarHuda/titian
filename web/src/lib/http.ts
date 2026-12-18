import { StrKey } from "@stellar/stellar-sdk";

export const json = (data: unknown, status = 200) =>
  Response.json(data, { status, headers: { "Access-Control-Allow-Origin": "*" } });
export const fail = (error: string, status = 400) => json({ error }, status);

/**
 * Public origin of this anchor. Fixed by HOME_DOMAIN in production so a forged Host header
 * cannot change the SEP-10 home domain; local dev falls back to the request URL.
 */
export function originOf(req: Request): string {
  const home = process.env.HOME_DOMAIN;
  if (home) return home.startsWith("localhost") ? `http://${home}` : `https://${home}`;
  return new URL(req.url).origin;
}
export const hostOf = (req: Request) => new URL(originOf(req)).host;

export const isAccount = (a: unknown): a is string => typeof a === "string" && StrKey.isValidEd25519PublicKey(a);

/** "12.5" -> 125000000n (7 decimals). */
export function toStroops(v: unknown): bigint | null {
  const s = String(v ?? "").trim();
  if (!/^\d+(\.\d{1,7})?$/.test(s)) return null;
  const [i, f = ""] = s.split(".");
  return BigInt(i) * 10_000_000n + BigInt(f.padEnd(7, "0"));
}

/** Reads JSON or form-encoded bodies (SEP-24 wallets send either). */
export async function body(req: Request): Promise<Record<string, string>> {
  const ct = req.headers.get("content-type") ?? "";
  if (ct.includes("application/json")) return req.json();
  const f = await req.formData();
  return Object.fromEntries([...f.entries()].map(([k, v]) => [k, String(v)]));
}

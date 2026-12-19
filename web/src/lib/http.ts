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

const hits = new Map<string, number[]>();
/** True when `key` made `max` calls in the last `windowSec`. The anchor gates offers on-chain
 *  (every intent needs its co-signature), so this is where buyer spam actually stops.
 *  ponytail: per-instance memory; move to a shared store (Redis) once there is real traffic. */
export function limited(key: string, max: number, windowSec: number): boolean {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((t) => now - t < windowSec * 1000);
  const over = recent.length >= max;
  if (!over) recent.push(now);
  hits.set(key, recent);
  return over;
}
// Vercel sets x-real-ip itself and overwrites x-forwarded-for, so neither can be spoofed there.
// Behind another proxy, use the hop that proxy appends instead.
export const ipOf = (req: Request) =>
  req.headers.get("x-real-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";

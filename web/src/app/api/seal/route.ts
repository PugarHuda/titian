// Seals a seller's payment account for a new offer: returns the hash the contract enforces
// and a box only this anchor can open. Nothing is stored here.
import { fail, json } from "@/lib/http";
import { sealPayee } from "@/lib/seal";

export async function POST(req: Request) {
  const { payee } = await req.json();
  const p = String(payee ?? "").trim();
  if (!p || p.length > 200) return fail("enter the account buyers pay, up to 200 characters");
  const { hash, box } = sealPayee(p);
  return json({ hash: hash.toString("hex"), box: box.toString("hex") });
}

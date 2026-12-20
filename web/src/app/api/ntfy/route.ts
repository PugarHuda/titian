// A seller's ntfy.sh alert topic. It is a MAC of the seller's account, so nobody can guess it
// from the (public) seller address; only a SEP-10 session for that account is told it.
import { ntfyTopic, verifyJwt } from "@/lib/anchor";
import { fail, json } from "@/lib/http";

export async function GET(req: Request) {
  const t = verifyJwt(req.headers.get("authorization"));
  if (!t) return fail("sign in with the seller account first", 401);
  return json({ topic: ntfyTopic(t.sub.split(":")[0]) });
}

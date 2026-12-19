// Returns a transaction, already signed by the anchor, that opens a USDC trustline for
// `account` (and creates the account if needed) with the anchor paying every reserve and fee.
// The buyer adds their own signature and submits it.
import { fail, ipOf, isAccount, json, limited } from "@/lib/http";
import { sponsorTrustline } from "@/lib/sponsor";

export async function POST(req: Request) {
  const { account } = await req.json();
  if (!isAccount(account)) return fail("account must be a G… address");
  if (limited(`sponsor:${ipOf(req)}`, 5, 3600)) return fail("too many sponsored accounts from here: try again in an hour", 429);
  // ponytail: per-instance counters; a shared store (Redis) if this ever runs on mainnet
  if (limited("sponsor:all", 300, 86400)) return fail("today's sponsored accounts are used up: try again tomorrow", 429);
  try {
    return json({ xdr: await sponsorTrustline(account) });
  } catch (e) {
    return fail(String((e as Error).message));
  }
}

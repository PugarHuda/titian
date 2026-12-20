// SEP-10 web authentication.
import { challenge, signJwt, verifyChallenge } from "@/lib/anchor";
import { body, fail, hostOf, isAccount, json, originOf } from "@/lib/http";

export async function GET(req: Request) {
  const account = new URL(req.url).searchParams.get("account");
  if (!isAccount(account)) return fail("account must be a G... address");
  return json({ transaction: challenge(account, hostOf(req)), network_passphrase: "Test SDF Network ; September 2015" });
}

export async function POST(req: Request) {
  try {
    const { transaction } = await body(req);
    const account = await verifyChallenge(transaction, hostOf(req));
    return json({ token: signJwt({ sub: account }, 3600, `${originOf(req)}/auth`) });
  } catch (e) {
    return fail(`invalid challenge: ${(e as Error).message}`);
  }
}

export const OPTIONS = () => new Response(null, { headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET, POST" } });

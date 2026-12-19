// Open orders, public view: ?seller=G… for a seller's dashboard, ?disputed=1 for the arbiter.
import { connection } from "next/server";
import { fail, isAccount, json } from "@/lib/http";
import { openIntents, publicIntent } from "@/lib/relay";

export async function GET(req: Request) {
  await connection();
  const q = new URL(req.url).searchParams;
  const seller = q.get("seller");
  const disputed = q.get("disputed") === "1";
  if (seller && !isAccount(seller)) return fail("seller must be a G… account");
  if (!seller && !disputed) return fail("pass seller=G… or disputed=1");
  const list = await openIntents((i) => (!seller || i.seller === seller) && (!disputed || i.disputed));
  return json({ intents: list.map(publicIntent) });
}

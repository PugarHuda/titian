// Atom feed of a seller's open orders. Any feed reader, or IFTTT/Zapier to Telegram or email,
// turns it into notifications without Titian storing anyone's contact details.
import { connection } from "next/server";
import { fail, isAccount, originOf } from "@/lib/http";
import { openIntents } from "@/lib/relay";

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

export async function GET(req: Request) {
  await connection();
  const seller = new URL(req.url).searchParams.get("seller") ?? "";
  if (!isAccount(seller)) return fail("seller must be a G… account");
  const o = originOf(req);
  const list = await openIntents((i) => i.seller === seller);
  const iso = (s: number) => new Date(s * 1000).toISOString();
  const entries = list.map((i) => `<entry>
<id>${o}/order/${i.intentId}</id>
<title>${esc(`${i.disputed ? "Disputed: " : ""}order #${i.intentId}: expect ${i.fiatDue} ${i.currency} for ${Number(i.amount) / 1e7} USDC`)}</title>
<updated>${iso(i.created)}</updated>
<link href="${o}/sell"/>
<summary>${esc(`Check your ${i.rail} account for ${i.fiatDue} ${i.currency}. Open until ${iso(i.expires)}.`)}</summary>
</entry>`);
  const xml = `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<id>${o}/api/feed?seller=${seller}</id>
<title>Titian orders for ${seller.slice(0, 4)}…${seller.slice(-4)}</title>
<updated>${list[0] ? iso(list[0].created) : new Date().toISOString()}</updated>
${entries.join("\n")}
</feed>`;
  return new Response(xml, { headers: { "Content-Type": "application/atom+xml; charset=utf-8" } });
}

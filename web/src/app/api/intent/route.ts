import { fail, json } from "@/lib/http";
import { intentView, publicIntent } from "@/lib/relay";


/** Open intent details, or `settled: true` once the contract removed it (fulfilled or cancelled). */
export async function GET(req: Request) {
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id) || id < 0) return fail("bad id");
  try {
    return json(publicIntent(await intentView(id)));
  } catch (e) {
    if (/Contract, #1\)/.test(String((e as Error).message))) return json({ settled: true });
    return fail(String((e as Error).message).slice(0, 200), 500);
  }
}

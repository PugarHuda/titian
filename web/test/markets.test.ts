// The QR markets table and its sample codes: every sample is well-formed EMVCo (TLV, CRC16 last).
import assert from "node:assert/strict";
import { test } from "node:test";

const { MARKETS, marketOf } = await import("../src/lib/gaian.ts");

const crc16 = (s: string) => {
  let c = 0xffff;
  for (const ch of Buffer.from(s)) {
    c ^= ch << 8;
    for (let i = 0; i < 8; i++) c = c & 0x8000 ? ((c << 1) ^ 0x1021) & 0xffff : (c << 1) & 0xffff;
  }
  return c.toString(16).toUpperCase().padStart(4, "0");
};
const tlv = (s: string) => {
  const out: Record<string, string> = {};
  for (let i = 0; i < s.length;) {
    const tag = s.slice(i, i + 2), n = Number(s.slice(i + 2, i + 4));
    out[tag] = s.slice(i + 4, i + 4 + n);
    i += 4 + n;
  }
  return out;
};

test("each sample QR parses as EMVCo TLV, names its country and currency, and carries a valid CRC", () => {
  const iso = { BR: "986", VN: "704", ID: "360", PH: "608", TH: "764" } as const;
  for (const [country, m] of Object.entries(MARKETS)) {
    const f = tlv(m.sample);
    assert.equal(f["58"], country, `${country}: tag 58`);
    assert.equal(f["53"], iso[country as keyof typeof iso], `${country}: tag 53`);
    assert.equal(f["63"], crc16(m.sample.slice(0, -4)), `${country}: CRC`);
    assert.ok(m.amount > 0 && m.amount <= m.max);
  }
});

test("an unknown country falls back to Brazil, never to an unchecked market", () => {
  assert.equal(marketOf("ID"), "ID");
  assert.equal(marketOf("XX"), "BR");
  assert.equal(marketOf(undefined), "BR");
  assert.equal(marketOf("__proto__"), "BR");
});

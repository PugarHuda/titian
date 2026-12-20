// Order-size matching (quotes.fits) and Gaian request signing (gaian.canonical / gaian.sign).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { fits } from "../src/lib/quotes.ts";
import { canonical, sign } from "../src/lib/gaian.ts";

const U = 10_000_000n;
const offer = (available: number, min = 0, max = 0) => ({ currency: "EUR", available: BigInt(available) * U, min_order: BigInt(min) * U, max_order: BigInt(max) * U });

test("an offer fits only orders inside its size rules and its liquidity", () => {
  assert.equal(fits(offer(50), "EUR", 10), true);
  assert.equal(fits(offer(50), "BRL", 10), false, "wrong currency");
  assert.equal(fits(offer(5), "EUR", 10), false, "not enough left");
  assert.equal(fits(offer(50, 20), "EUR", 10), false, "below its minimum order");
  assert.equal(fits(offer(50, 0, 8), "EUR", 10), false, "above its maximum order");
  assert.equal(fits(offer(50, 10, 10), "EUR", 10), true, "a one-buyer payout offer takes exactly its amount");
  assert.equal(fits(offer(5, 10), "EUR", 0), false, "any size: still needs a minimum it can fill");
});

test("Gaian bodies are signed as compact JSON with sorted top-level keys, base64url with padding", () => {
  assert.equal(canonical({ quoteId: "q", amount: 25, chainId: 148 }), '{"amount":25,"chainId":148,"quoteId":"q"}');
  assert.equal(canonical(), "");
  const raw = createHmac("sha256", "s3cret").update("kPOST/api/v2/orders{\"quoteId\":\"q\"}1700000000").digest("base64");
  const got = sign("k", "s3cret", "POST", "/api/v2/orders", '{"quoteId":"q"}', "1700000000");
  assert.equal(got, raw.replace(/\+/g, "-").replace(/\//g, "_"));
  assert.ok(got.endsWith("="), "padding kept, as Gaian requires");
  assert.ok(!/[+/]/.test(got));
});

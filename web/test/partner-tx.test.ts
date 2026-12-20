// The anchor signs transactions that Gaian and Trustless Work build: these checks are what stops
// a partner API (or anyone in its place) from getting the anchor key to sign something else.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Account, Asset, Keypair, Networks, Operation, TransactionBuilder } from "@stellar/stellar-sdk";

process.env.ANCHOR_SECRET ??= Keypair.random().secret();
const { checkGaianTx } = await import("../src/lib/treasury.ts");
const { checkTwTx } = await import("../src/lib/tw.ts");
const { USDC_ISSUER } = await import("../src/lib/config.ts");

const anchor = Keypair.random().publicKey(), gaian = Keypair.random().publicKey();
const usdc = new Asset("USDC", USDC_ISSUER);
const tx = (...ops: ReturnType<typeof Operation.payment>[]) => {
  const b = new TransactionBuilder(new Account(anchor, "1"), { fee: "100", networkPassphrase: Networks.TESTNET });
  ops.forEach((o) => b.addOperation(o));
  return b.setTimeout(60).build();
};

test("a Gaian payout of USDC up to what was paid in is signed", () => {
  checkGaianTx(tx(Operation.payment({ destination: gaian, asset: usdc, amount: "4.79" })), anchor, 4.8388);
});
test("more than was paid in, another asset, or another operation is refused", () => {
  assert.throws(() => checkGaianTx(tx(Operation.payment({ destination: gaian, asset: usdc, amount: "5" })), anchor, 4.8388));
  assert.throws(() => checkGaianTx(tx(Operation.payment({ destination: gaian, asset: Asset.native(), amount: "1" })), anchor, 4.8388));
  assert.throws(() => checkGaianTx(tx(Operation.payment({ destination: gaian, asset: usdc, amount: "1" }), Operation.setOptions({ masterWeight: 0 }) as never), anchor, 4.8388));
  assert.throws(() => checkGaianTx(tx(Operation.payment({ destination: gaian, asset: usdc, amount: "1", source: gaian })), anchor, 4.8388));
  assert.throws(() => checkGaianTx(tx(Operation.payment({ destination: gaian, asset: usdc, amount: "1" })), gaian, 4.8388));
});
test("a Trustless Work call must be one contract call from the signer", () => {
  assert.throws(() => checkTwTx(tx(Operation.payment({ destination: gaian, asset: usdc, amount: "1" })), anchor));
});

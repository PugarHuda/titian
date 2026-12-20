// Refunds: a payment when the account holds this USDC, a claimable balance only it can claim otherwise.
import assert from "node:assert/strict";
import { test } from "node:test";
import { Keypair, Operation, TransactionBuilder, Account, Networks, BASE_FEE } from "@stellar/stellar-sdk";

const { holdsUsdc, refundOp } = await import("../src/lib/treasury.ts");
const { USDC_ISSUER } = await import("../src/lib/config.ts");
const user = Keypair.random().publicKey();
const op = (o: ReturnType<typeof Operation.payment>) =>
  new TransactionBuilder(new Account(Keypair.random().publicKey(), "1"), { fee: BASE_FEE, networkPassphrase: Networks.TESTNET }).addOperation(o).setTimeout(0).build().operations[0];

test("only a trustline to the anchor's USDC issuer counts", () => {
  assert.equal(holdsUsdc([{ asset_type: "native" }]), false);
  assert.equal(holdsUsdc([{ asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: Keypair.random().publicKey() }]), false);
  assert.equal(holdsUsdc([{ asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: USDC_ISSUER }]), true);
  assert.equal(holdsUsdc(undefined), false);
});

test("a refund is a payment to a holder and a claimable balance for anyone else", () => {
  const pay = op(refundOp(user, "4.5", true)) as { type: string; destination?: string; amount?: string };
  assert.equal(pay.type, "payment");
  assert.equal(pay.destination, user);
  assert.equal(pay.amount, "4.5000000");
  const cb = op(refundOp(user, "4.5", false)) as { type: string; claimants?: { destination: string }[]; asset?: { code: string; issuer: string } };
  assert.equal(cb.type, "createClaimableBalance");
  assert.deepEqual(cb.claimants?.map((c) => c.destination), [user]);
  assert.equal(cb.asset?.issuer, USDC_ISSUER);
});

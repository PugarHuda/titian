import { json } from "@/lib/http";
import { METHODS } from "@/lib/sep6";

const methods = Object.keys(METHODS);
export const GET = () =>
  json({
    deposit: { USDC: { enabled: true, authentication_required: true, min_amount: 1, max_amount: 1000, funding_methods: methods } },
    withdraw: {
      USDC: {
        enabled: true, authentication_required: true, min_amount: 1, max_amount: 1000, funding_methods: methods,
        types: Object.fromEntries(methods.map((m) => [m, { fields: { dest: { description: `your ${METHODS[m]} account that buyers pay` } } }])),
      },
    },
    "deposit-exchange": { USDC: { enabled: false } },
    "withdraw-exchange": { USDC: { enabled: false } },
    fee: { enabled: true, authentication_required: true, description: "0.25% of the USDC, taken on release" },
    transactions: { enabled: true, authentication_required: true },
    transaction: { enabled: true, authentication_required: true },
    features: { account_creation: false, claimable_balances: false },
  });

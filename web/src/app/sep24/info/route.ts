import { json } from "@/lib/http";

export const GET = () =>
  json({
    deposit: { USDC: { enabled: true, min_amount: 1, max_amount: 1000 } },
    withdraw: { USDC: { enabled: true, min_amount: 1, max_amount: 1000 } },
    fee: { enabled: true, description: "0.25% of the USDC, taken on release" },
    features: { account_creation: false, claimable_balances: false },
  });

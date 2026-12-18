import { json } from "@/lib/http";

export const GET = () =>
  json({
    deposit: { USDC: { enabled: true, min_amount: 1, max_amount: 500 } },
    withdraw: { USDC: { enabled: false } },
    fee: { enabled: false },
    features: { account_creation: false, claimable_balances: false },
  });

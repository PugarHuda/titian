import { json } from "@/lib/http";
import { CORRIDORS, receiverType } from "@/lib/sep31";

// One receiver type per payout corridor, so the SEP-12 customer says where the money goes.
export const GET = () =>
  json({
    receive: {
      USDC: {
        enabled: true,
        quotes_supported: false,
        quotes_required: false,
        min_amount: 1,
        max_amount: 1000,
        fee_fixed: 0,
        fee_percent: 0,
        sep12: {
          sender: { types: { "sep31-sender": { description: "No KYC below the on-chain limits: send this type with no fields" } } },
          receiver: {
            types: Object.fromEntries(
              Object.entries(CORRIDORS).map(([cur, what]) => [receiverType(cur), { description: `Paid out in ${cur} to the receiver's ${what} by a local peer-to-peer buyer. Testnet: on the simulated demo bank rail` }]),
            ),
          },
        },
      },
    },
  });

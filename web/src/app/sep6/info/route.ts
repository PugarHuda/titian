import { json } from "@/lib/http";
import { METHODS } from "@/lib/sep6";
import { QR_METHODS } from "@/lib/treasury";

const methods = Object.keys(METHODS);
export const GET = () =>
  json({
    deposit: { USDC: { enabled: true, authentication_required: true, min_amount: 1, max_amount: 1000, funding_methods: methods } },
    withdraw: {
      USDC: {
        enabled: true, authentication_required: true, min_amount: 1, max_amount: 1000, funding_methods: [...methods, ...Object.keys(QR_METHODS)],
        types: {
          ...Object.fromEntries(methods.map((m) => [m, { fields: { dest: { description: `your ${METHODS[m]} account that buyers pay` } } }])),
          // paid by the anchor through Gaian, out of its Fystack treasury
          QR_BR: { fields: { dest: { description: "a PIX QR code (copy-and-paste text)" }, dest_extra: { description: "the amount in BRL", optional: true } } },
          QR_VN: { fields: { dest: { description: "a VietQR code (text)" }, dest_extra: { description: "the amount in VND", optional: true } } },
          QR_ID: { fields: { dest: { description: "a QRIS code (text)" }, dest_extra: { description: "the amount in IDR", optional: true } } },
          QR_PH: { fields: { dest: { description: "a QR Ph code (text)" }, dest_extra: { description: "the amount in PHP", optional: true } } },
          QR_TH: { fields: { dest: { description: "a Thai PromptPay code (text)" }, dest_extra: { description: "the amount in THB", optional: true } } },
        },
      },
    },
    "deposit-exchange": { USDC: { enabled: false } },
    "withdraw-exchange": { USDC: { enabled: false } },
    fee: { enabled: true, authentication_required: true, description: "0.25% of the USDC, taken on release" },
    transactions: { enabled: true, authentication_required: true },
    transaction: { enabled: true, authentication_required: true },
    features: { account_creation: false, claimable_balances: false },
  });

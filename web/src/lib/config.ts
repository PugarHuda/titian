import { Networks } from "@stellar/stellar-sdk";

export const RPC_URL = "https://soroban-testnet.stellar.org";
export const HORIZON_URL = "https://horizon-testnet.stellar.org";
export const PASSPHRASE = Networks.TESTNET;
export const CONTRACT_ID = process.env.NEXT_PUBLIC_CONTRACT_ID || "CBCGNFGHEX35OHLOBLJRLCBAOAV36YNQYYKJ4X5QUEHTQY3NSOVBCYSS";
export const USDC_ISSUER = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
export const USDC_SAC = "CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA";
export const REFLECTOR_FX = "CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W";
export const EXPERT = "https://stellar.expert/explorer/testnet";

export const USDC_UNIT = 10_000_000n;
export const PRICE_SCALE = 10_000_000;

/** Payment rails the contract knows. `demo` is the public test rail signed by Titian's demo attestor. */
export const RAILS: Record<string, { label: string; decimals: number; hint: string }> = {
  demo: { label: "Titian Demo Bank", decimals: 2, hint: "Simulated bank transfer, signed by a test attestor (testnet only)" },
  paypal: { label: "PayPal (sandbox)", decimals: 2, hint: "A real PayPal sandbox payment, proven by Reclaim's public attestor" },
  wise: { label: "Wise", decimals: 2, hint: "Proven with Reclaim zkTLS from your Wise session" },
  revolut: { label: "Revolut", decimals: 2, hint: "Proven with Reclaim zkTLS from your Revolut session" },
};

/** ntfy.sh topic for a seller's order alerts. Orders are public on-chain, so it needs no secret. */
export const ntfyTopic = (seller: string) => `titian-${seller.slice(-16).toLowerCase()}`;

// SEP amounts: exact to the stroop, no grouping separators, trailing zeros dropped
export const fmtUsdc = (v: bigint | number) => (Number(v) / 1e7).toFixed(7).replace(/\.?0+$/, "");
export const fmtFiat = (minor: bigint | number, decimals = 2) => (Number(minor) / 10 ** decimals).toFixed(decimals);

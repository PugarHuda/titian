// SEP-6, the programmatic transfer API, on the same machinery as SEP-24:
// - deposit: the anchor reserves the cheapest fitting offer for the account and returns the
//   seller's bank details as instructions; the buyer proves the transfer at more_info_url.
// - withdraw: the classic path (USDC to the anchor with a hash memo, listed through SEP-31).
export const METHODS: Record<string, string> = { SEPA: "EUR", FPS: "GBP", PIX: "BRL", SPEI: "MXN", CBU: "ARS", INTERAC: "CAD", PROMPTPAY: "THB" };
export const methodOf = (q: URLSearchParams) => (q.get("funding_method") ?? q.get("type") ?? "SEPA").toUpperCase();
export const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET" };

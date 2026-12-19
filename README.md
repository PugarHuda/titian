# Titian

**Get USDC with the bank app you already use.** Titian is a peer-to-peer USDC anchor on Stellar. Sellers lock USDC in
a Soroban escrow. A buyer pays a seller with an ordinary bank transfer, proves the transfer with a zkTLS attestation,
and the contract checks that proof on-chain before it releases the USDC. To any Stellar wallet, Titian looks like a
normal SEP-24 anchor. The money behind it comes from people instead of a licensed company.

*Titian* is Indonesian for the narrow plank bridge you cross a river on.

- Live app: https://titian-six.vercel.app (Stellar testnet)
- Escrow contract: [`CCMKIXRIC3PYT2SXV6LSEAMO6YYEHRZGG4U62TMMWZAIUVLBKWWCOLDJ`](https://stellar.expert/explorer/testnet/contract/CCMKIXRIC3PYT2SXV6LSEAMO6YYEHRZGG4U62TMMWZAIUVLBKWWCOLDJ)
- Anchor home domain for wallets: `titian-six.vercel.app`

![Buy page](docs/buy.png)

## The problem

Stellar wallets already know how to deposit fiat through anchors (SEP-24). In most countries, though, there is no
anchor. Running one takes a licence, banking partners and working capital. Meanwhile people in those countries
already hold bank and payment-app accounts, and some of them would happily sell USDC for local money.

Peer-to-peer trading fills that gap today on Telegram and in exchange P2P desks. Those desks have one weak point:
someone, either the counterparty or a moderator, has to decide whether the bank transfer really happened.

Titian moves that decision into a contract. The contract does not trust a screenshot. It accepts a signed record of
the transfer, taken straight from the payment provider's own TLS session.

## How it works

```
 seller                     Soroban escrow                         buyer
   │  create_offer(USDC, price,│                                     │
   │  rail, keccak(payee),     │ checks price vs Reflector (±3%)     │
   │  sealed payee) ─────────▶ │ copies the rail's rules into offer  │
   │                           │ ◀─── signal_intent(amount)          │  locks USDC for 1 hour,
   │                           │      re-checks price, buyer limit   │  anchor reveals the payee
   │ ◀──────────── bank transfer of the quoted fiat amount ───────── │
   │                           │ ◀─── fulfill(intent, zkTLS claim)   │
   │                           │  1. rebuilds the claim hash         │
   │                           │  2. recovers k-of-n attestors       │
   │                           │  3. checks amount, keccak(recipient)│
   │                           │     currency, time, provider,       │
   │                           │     intent id, payment never reused │
   │                           │ ───── USDC minus 0.25% fee ───────▶ │
   │                                                                 │
   │  no proof possible? seller_release, or dispute → 2-of-3 panel   │
```

### What the contract verifies, and why it matters

Reclaim's own Soroban verifier only checks that a witness signed *some* 32-byte digest. Whatever the caller says the
digest means is trusted, so a caller could claim that the signed payment was larger than it was. Titian's
`verify_claim` (`contracts/ramp/src/lib.rs`) does three things instead:

1. It rebuilds the digest itself: `keccak256(provider \n parameters \n context)`, then the claim message, then
   EIP-191, using Soroban's keccak and `secp256k1_recover` host functions.
2. It recovers every signer and requires at least `threshold` **distinct** attestors trusted for that payment rail
   (k-of-n). Each rail has its own attestor set and `providerHash`, and each offer **copies those rules when it is
   created**, so a later admin change cannot touch existing offers.
3. Once the signature is valid, every byte of the claim is attested. Only then does it read the fields:

| Check | Stops |
|---|---|
| `providerHash` equals the rail's | a look-alike provider pointed at a server the attacker controls |
| `contextMessage` equals the intent id | copying someone's proof from the mempool into your own intent |
| `keccak(recipient)` equals the offer's payee hash | paying somebody else, then claiming |
| amount ≥ fiat due, currency matches | underpaying, or paying in another currency |
| payment time ≥ intent creation | replaying an old, unrelated transfer |
| nullifier `keccak(providerHash ‖ paymentId)` is unused | settling two intents with one transfer |

The test `verifies_real_reclaim_attestor_signature` feeds the contract a **real production Reclaim proof**, signed
by live attestor `0x2448…9072`. The proof verifies, and changing one byte of it makes verification fail. So the
on-chain digest matches what Reclaim attestors actually sign.

### Safety nets and trust model

| Mechanism | What it does |
|---|---|
| Rules pinned per offer | An offer stores the attestors, threshold and field names it was listed with. A new rail config, or a stolen admin key, cannot release existing escrow. Test: `admin_cannot_swap_attestors_under_an_offer`. |
| Private payee | The seller's IBAN / PIX key is not on-chain in the clear. The offer stores `keccak256(payee)`, which the contract matches against the proof, plus the payee sealed with AES-256-GCM for the anchor. The anchor reveals it only to the buyer who reserved. |
| `seller_release` | If the proof service is down, the seller confirms the money arrived and releases the USDC by hand. |
| `dispute` / `vote` | The buyer (through the anchor), the caller or the seller freezes an open order. Both sides can attach notes on-chain (`add_evidence`: a bank reference, a payment time, a receipt's sha256). A panel of arbiters votes, and k matching votes (2 of 3 on testnet) execute. The panel can only send the order to the buyer or back to the seller, and a late valid proof still settles it. If the panel has not decided 7 days after expiry, anyone can return it to the seller, so a dispute cannot freeze liquidity forever. Open disputes, votes and notes are public at `/disputes`. Test: `panel_votes_and_slashes_the_bond`. |
| Seller bond | Listing an offer locks a bond on top of it (5% on testnet). When the panel rules for the buyer, 10% of the order moves from the seller's bond to the buyer, capped at the bond. A seller who ignores real payments pays for it, and their "disputes lost" count shows next to every offer. |
| Order rules per offer | Sellers set a minimum and maximum order size, and can require that every order is co-signed by the anchor (`gate`, as in ZKP2P's gating service). The anchor co-signs only after SEP-10 sign-in and a per-IP and per-account rate limit, so bots cannot lock the seller's liquidity from fresh accounts. Test: `offer_rules_size_and_gate`. |
| Escrow invariant | A randomised test runs 600 steps of every entry point (offers, orders, proofs, releases, disputes, votes, expiries, withdrawals, remittances) and checks after each step that the contract's USDC balance equals the sum of every offer's available, locked and bond amounts. Test: `escrow_always_backs_every_offer`. |
| Buyer limits | A new account can reserve up to 100 USDC. Each purchase settled by a proof or by the panel adds 100, up to 1,000. A seller's manual release does not count, so a seller cannot raise a sock-puppet buyer's limit. This bounds how much liquidity one fresh account can lock without paying. |
| Protocol fee | 0.25% of released USDC, capped at 1% in the contract. If the fee cannot be delivered (say `fee_to` loses its trustline), it is waived, so nothing the admin does can block a buyer's release. |
| Oracle average | The ±3% band uses a time-weighted average of the last 5 Reflector records (`prices`): each price counts for as long as it was the latest. One bad tick cannot move it, and a stale record does not count as much as a fresh one. Tests: `price_band_enforced`, `reference_price_is_time_weighted`. |
| Split server keys | The SEP-10 signing key, the HMAC key for transaction ids and the payee-sealing key are separate (`ANCHOR_SECRET`, `TITIAN_MAC_KEY`, `TITIAN_SEAL_KEY`), so leaking one does not give away the others. |
| Parser property tests | `parse_decimal` and the JSON field reader are checked against thousands of generated inputs, with `serde_json` as the reference. Escaped values are refused rather than misread. |

### Sending money home: two peer-to-peer legs

A buyer can choose **Send to someone's bank** instead of **USDC to my wallet**. They pay a EUR seller as usual and give
the recipient's Pix key. When the proof settles, the USDC does not go to a wallet. The contract turns it into a new
BRL cash-out offer in the sender's name, priced at the oracle rate, with the recipient's Pix key as payee. The next
BRL buyer pays the family directly, and their USDC comes from that offer. Neither leg needs a licensed company, and
if nobody buys, the sender can take the USDC back on the Sell page. Test: `remittance_becomes_a_cash_out_offer`.

<img src="docs/remit.png" width="380" alt="Send to someone's bank"> <img src="docs/pay.png" width="380" alt="Pay card with SEPA QR">

### Getting started without XLM

A new Stellar account needs XLM before it can hold USDC. Titian pays that reserve for the buyer with **sponsored
reserves** (CAP-33): `/api/sponsor` returns a transaction in which the anchor creates the account if needed and
sponsors its USDC trustline, and the user only adds their signature. The **Test wallet** on the home page is made
this way and holds 0 XLM.

### For sellers

- **Pay QR codes.** The pay screen shows a SEPA QR (EPC069-12) for EUR and a Pix *copia e cola* code (EMV, CRC16)
  for BRL, with the amount filled in, so a buyer scans instead of typing an IBAN.
- **Seller record.** Every offer shows the seller's sales, average release time and disputes lost, all from the
  contract.
- **Notifications.** `/sell` raises a browser notification when an order arrives, and `/api/feed?seller=G…` is an
  Atom feed of open orders that works with any feed reader, IFTTT or Zapier.
- **Receipts.** `/receipts` lists every release, panel vote and slashed bond from the last week, read straight from
  the contract's events, each linked to its transaction.
- `close_offer` returns the unsold USDC and the bond once no order is open; `set_price` lets a seller reprice to
  compete.

![Receipts page](docs/receipts.png)

### A stateless anchor (SEP-1, 10, 12, 24, 38)

The anchor server (`web/src/app/{.well-known,auth,kyc,sep24,sep38}`) implements SEP-1, SEP-10, SEP-12, SEP-24 and
SEP-38 without any database:

- SEP-24 transaction ids are HMAC-tagged, so the server can check them without storing them.
- Each deposit's status (`pending_user_transfer_start` → `completed` / `expired`) is written to the escrow contract
  under `sha256(id)`, namespaced by the anchor's address. `GET /sep24/transaction` reads it back from the chain.
- Anyone can audit every deposit this anchor has ever handled, straight from the contract. Fees show up as
  `amount_fee`, and a disputed deposit shows as `on_hold`.
- SEP-38 prices come from the cheapest live offer that can fill the order. A firm quote's id is a signed token that
  carries the quote, so nothing is stored. A SEP-24 deposit started with `quote_id` reserves exactly the quoted offer
  and size.
- SEP-12 answers `ACCEPTED` with no fields: on-chain buyer limits take the place of KYC at these sizes, and wallets
  that check SEP-12 before a deposit get a clear answer instead of a missing server.

This was tested end to end with **SDF's demo wallet**. It discovered Titian from `stellar.toml`, signed in with
SEP-10, opened the SEP-24 deposit, and showed the transfer as `completed` with the USDC in its balance:

![SDF demo wallet showing a completed Titian deposit](docs/sdf-demo-wallet-completed.png)

## Stellar features used

| Feature | Where |
|---|---|
| Soroban smart contract (escrow, intents, panel disputes, seller bonds, reputation, buyer limits, remittances, SEP-24 status) | `contracts/ramp` |
| Sponsored reserves (CAP-33) | new buyers get a USDC trustline with 0 XLM (`web/src/lib/sponsor.ts`) |
| Contract events | `/receipts`, read with `getEvents` |
| Soroban host crypto: `keccak256`, `secp256k1_recover` | zkTLS claim verification, payee hash |
| Reflector oracle (forex feed: `prices` time-weighted average, `lastprice` fallback, `decimals`) | price band on offers and intents; `fair_price` view |
| Stellar Asset Contract for Circle testnet USDC (`transfer`, `try_transfer`) | escrow transfers, protocol fee |
| SEP-1 `stellar.toml`, SEP-10 web auth, SEP-12 customer, SEP-24 interactive deposit, SEP-38 quotes | `web/src/app/.well-known`, `auth`, `kyc`, `sep24`, `sep38` |
| Classic path payments on the DEX | "Get testnet USDC" for sellers |
| Freighter | sellers sign `create_offer`, `close_offer`, `seller_release`, `dispute`, `add_evidence`; panel members sign `vote` |

## Try it

1. **In the browser:** open https://titian-six.vercel.app, choose **Test wallet** (a sponsored account with 0 XLM)
   or sign in with Freighter, reserve some USDC, then press **Send … and prove it**. The web app signs in with SEP-10 too, so an
   order can only be opened by the account that will receive the USDC. The page shows the settlement transaction and the signed transfer record.
2. **From a real Stellar wallet:** at https://demo-wallet.stellar.org, generate a keypair, choose **Add asset** with
   `USDC` and home domain `titian-six.vercel.app`, add the trustline, then pick **SEP-24 Deposit**.
3. **As a seller, or to cash out:** open `/sell` with Freighter on testnet. **Get 200 testnet USDC** swaps XLM on
   the DEX. Then list an offer, or choose **Cash out to my bank** to offer USDC at the oracle rate. If your price is
   more than 3% from the oracle rate, the contract refuses the offer. Orders on your offers appear with **release**
   and **dispute** buttons.
4. **Send money home:** pick **Send to someone's bank**, enter a Pix key such as `pix:familia@banco.br`, pay in EUR
   and prove it. Switch to **Pay in BRL** and the new cash-out offer appears; buying from it shows the family's Pix
   key and a Pix QR code.
5. **Disputes:** on the buy screen, **I paid but the proof fails** freezes the order and lets you add notes for the
   panel. It shows up at `/disputes`, where panel members vote with Freighter, or from a terminal:
   `node web/scripts/vote.ts <order> buyer ADMIN_SECRET`.
6. **From a script:** `node web/scripts/sep24-wallet.ts https://titian-six.vercel.app` plays the wallet side of the
   protocol (SEP-1 → SEP-10 → SEP-24 → reserve → prove → poll status). `node web/scripts/smoke.ts` runs, on testnet, a
   purchase by a sponsored 0-XLM buyer, a remittance that becomes a BRL cash-out offer, and a dispute with a note,
   two panel votes and a slashed bond.

## What is real and what is simulated

- **Simulated: the bank, on the demo rail.** On testnet, the "Titian Demo Bank" rail is signed by a test attestor
  key that the app server holds. That key signs claims in exactly the format Reclaim attestors use (via the Reclaim
  js-sdk's own `createSignDataForClaim`), so the contract runs the same verification path. The contract trusts this
  key **only** for the `demo` rail, so it can never sign for a real payment rail.
- **Real rails (Wise, Revolut, …) are wired but not enabled.** The rails go through `/api/reclaim/start` and
  `/api/reclaim/callback`. Enabling one needs a Reclaim app id/secret and a provider id. The operator registers the
  rail on-chain with `set_provider`, giving Reclaim's attestor addresses and that provider's `providerHash`.
- **"zkTLS" means an attestor's signature here, not an on-chain SNARK.** The TLS session is proven to the Reclaim
  attestor network. On-chain, the contract verifies that attestor's ECDSA signature and the claim contents.
- **The panel is three testnet keys held by the team.** In production its members would be independent (other
  sellers, a dispute service, a community multisig). Their power is bounded by the contract: k of them can only decide
  between the buyer and the seller of a frozen order.
- **Cash-out runs through the web app, not SEP-24 withdraw.** A wallet-initiated withdraw would mean the anchor takes
  custody of the USDC first. Titian keeps the user's USDC in the user's own offer instead.
- **Open risks.** Anyone can reserve liquidity and never pay. That is bounded by the 1-hour expiry, one open order per
  (caller, recipient), SEP-10 sign-in on the web, and buyer limits that start at 100 USDC. A production version would
  add a small buyer deposit. Seller KYC and AML are out of scope for this prototype.
- **Not built, and why:**
  - Yield on idle seller USDC (Blend): lent-out USDC can be stuck when the pool is fully used, and the escrow must
    always pay a buyer who proves payment. The invariant test above would fail by design.
  - An IDR rail: Reflector's testnet forex feed has no IDR, so the price band cannot be checked.
  - Passkey smart wallets: they need SEP-45 auth for contract accounts.
  - A second attestation network next to Reclaim: the k-of-n threshold is in the contract, but it needs an account
    with a second network.
  - A full reverse auction: sellers compete by repricing (`set_price`), and buyers see the cheapest offer first.
  - A Telegram bot: the Atom feed covers notifications without a bot token.

## Repository

```
contracts/ramp/        Soroban escrow (Rust, soroban-sdk 30) + 28 tests
  src/lib.rs           offers, intents, fulfill, panel disputes, bonds, remittances, limits, fee, Reflector band, SEP-24 status
  src/proof.rs         claim digest, JSON field reader, decimal parser (pure, no_std)
  src/test.rs          signed-claim tests incl. a real Reclaim production proof, and the escrow invariant fuzz test
web/                   Next.js 16 app: buyer + seller UI and the SEP-1/10/12/24/38 anchor
  src/lib/anchor.ts    SEP-10 challenges, JWT, stateless SEP-24 transactions
  src/lib/quotes.ts    SEP-38 pricing from live offers
  src/lib/seal.ts      payee hash + AES-GCM sealing for the anchor
  src/lib/demoAttest.ts demo-rail attestor (Reclaim-format claims)
  src/lib/sponsor.ts   sponsored account + trustline (CAP-33)
  src/lib/payQr.ts     SEPA (EPC) and Pix QR payloads
  scripts/             seed, smoke test, SEP-24 wallet simulator, panel vote
scripts/deploy-testnet.sh   build, test, deploy, seed
```

### Run it yourself

```bash
cargo test                          # contract tests
bash scripts/deploy-testnet.sh      # needs stellar CLI identities + .secrets.env (see the script)
cd web && npm install && npm run dev
```

The server needs these environment variables:

- `ANCHOR_SECRET`: the relayer / SEP-10 signing key; it also sponsors new buyers' reserves.
- `TITIAN_MAC_KEY` and `TITIAN_SEAL_KEY`: transaction-id HMAC and payee sealing (derived from `ANCHOR_SECRET` if unset).
- `DEMO_ATTESTOR_KEY` and `DEMO_PROVIDER_HASH`: for the demo rail.
- `NEXT_PUBLIC_CONTRACT_ID`.
- `HOME_DOMAIN`: in production.
- Optional: `RECLAIM_APP_ID`, `RECLAIM_APP_SECRET`, `RECLAIM_PROVIDER_<RAIL>`.

Built for the Build Your Bridge hackathon (December 2026).

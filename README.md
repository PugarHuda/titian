# Titian

**Get USDC with the bank app you already use.** Titian is a peer-to-peer USDC anchor on Stellar. Sellers lock USDC in
a Soroban escrow. A buyer pays a seller with an ordinary bank transfer, proves the transfer with a zkTLS attestation,
and the contract checks that proof on-chain before it releases the USDC. To any Stellar wallet, Titian looks like a
normal SEP-24 anchor. The money behind it comes from people instead of a licensed company.

*Titian* is Indonesian for the narrow plank bridge you cross a river on.

- Live app: https://titian-six.vercel.app (Stellar testnet)
- Escrow contract: [`CDW2RVDLKHDBUPT6SE5VQF4CHKM5U6TJWJPY3WMMEX7J7GSCABXQZ2F4`](https://stellar.expert/explorer/testnet/contract/CDW2RVDLKHDBUPT6SE5VQF4CHKM5U6TJWJPY3WMMEX7J7GSCABXQZ2F4)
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
   │  no proof possible? seller_release, or dispute → arbiter decides│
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
| `dispute` / `resolve` | The buyer (through the anchor), the caller or the seller freezes an open order. The arbiter can only send it to the buyer or back to the seller, and a late valid proof still settles it. If the arbiter has not ruled 7 days after expiry, anyone can return it to the seller, so a dispute cannot freeze liquidity forever. Open disputes are public at `/disputes`. |
| Buyer limits | A new account can reserve up to 100 USDC. Each purchase settled by a proof or by the arbiter adds 100, up to 1,000. A seller's manual release does not count, so a seller cannot raise a sock-puppet buyer's limit. This bounds how much liquidity one fresh account can lock without paying. |
| Protocol fee | 0.25% of released USDC, capped at 1% in the contract. If the fee cannot be delivered (say `fee_to` loses its trustline), it is waived, so nothing the admin does can block a buyer's release. |
| Oracle average | The ±3% band uses the mean of the last 5 Reflector records (`prices`), so one bad tick cannot move it. Test: `price_band_enforced` uses a 5.00 outlier as the last tick. |
| Parser property tests | `parse_decimal` and the JSON field reader are checked against thousands of generated inputs, with `serde_json` as the reference. Escaped values are refused rather than misread. |

### A stateless anchor (SEP-1, 10, 24, 38)

The anchor server (`web/src/app/{.well-known,auth,sep24,sep38}`) implements SEP-1, SEP-10, SEP-24 and SEP-38 without
any database:

- SEP-24 transaction ids are HMAC-tagged, so the server can check them without storing them.
- Each deposit's status (`pending_user_transfer_start` → `completed` / `expired`) is written to the escrow contract
  under `sha256(id)`, namespaced by the anchor's address. `GET /sep24/transaction` reads it back from the chain.
- Anyone can audit every deposit this anchor has ever handled, straight from the contract. Fees show up as
  `amount_fee`, and a disputed deposit shows as `on_hold`.
- SEP-38 prices come from the cheapest live offer that can fill the order. A firm quote's id is a signed token that
  carries the quote, so nothing is stored. A SEP-24 deposit started with `quote_id` reserves exactly the quoted offer
  and size.

This was tested end to end with **SDF's demo wallet**. It discovered Titian from `stellar.toml`, signed in with
SEP-10, opened the SEP-24 deposit, and showed the transfer as `completed` with the USDC in its balance:

![SDF demo wallet showing a completed Titian deposit](docs/sdf-demo-wallet-completed.png)

## Stellar features used

| Feature | Where |
|---|---|
| Soroban smart contract (escrow, intents, disputes, reputation, buyer limits, SEP-24 status) | `contracts/ramp` |
| Soroban host crypto: `keccak256`, `secp256k1_recover` | zkTLS claim verification, payee hash |
| Reflector oracle (forex feed: `prices` 5-record average, `lastprice` fallback, `decimals`) | price band on offers and intents; `fair_price` view |
| Stellar Asset Contract for Circle testnet USDC (`transfer`, `try_transfer`) | escrow transfers, protocol fee |
| SEP-1 `stellar.toml`, SEP-10 web auth, SEP-24 interactive deposit, SEP-38 quotes | `web/src/app/.well-known`, `auth`, `sep24`, `sep38` |
| Classic path payments on the DEX | "Get testnet USDC" for sellers |
| Freighter | sellers sign `create_offer`, `withdraw`, `seller_release`, `dispute`; the arbiter signs `resolve` |

## Try it

1. **In the browser:** open https://titian-six.vercel.app, choose **Make me a testnet wallet** (or sign in with
   Freighter), reserve some USDC, then press **Send … and prove it**. The web app signs in with SEP-10 too, so an
   order can only be opened by the account that will receive the USDC. The page shows the settlement transaction and the signed transfer record.
2. **From a real Stellar wallet:** at https://demo-wallet.stellar.org, generate a keypair, choose **Add asset** with
   `USDC` and home domain `titian-six.vercel.app`, add the trustline, then pick **SEP-24 Deposit**.
3. **As a seller, or to cash out:** open `/sell` with Freighter on testnet. **Get 200 testnet USDC** swaps XLM on
   the DEX. Then list an offer, or choose **Cash out to my bank** to offer USDC at the oracle rate. If your price is
   more than 3% from the oracle rate, the contract refuses the offer. Orders on your offers appear with **release**
   and **dispute** buttons.
4. **Disputes:** on the buy screen, **I paid but the proof fails** freezes the order. It shows up at `/disputes`,
   where the arbiter's wallet can pay the buyer or return the USDC to the seller.
5. **From a script:** `node web/scripts/sep24-wallet.ts https://titian-six.vercel.app` plays the wallet side of the
   protocol (SEP-1 → SEP-10 → SEP-24 → reserve → prove → poll status). `node web/scripts/smoke.ts` runs a purchase
   and a dispute resolved by the arbiter on testnet.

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
- **The arbiter is the admin key on testnet.** In production it would be a multisig or a dispute service. Its power
  is bounded by the contract: it can only decide between the buyer and the seller of a frozen order.
- **Cash-out runs through the web app, not SEP-24 withdraw.** A wallet-initiated withdraw would mean the anchor takes
  custody of the USDC first. Titian keeps the user's USDC in the user's own offer instead.
- **Open risks.** Anyone can reserve liquidity and never pay. That is bounded by the 1-hour expiry, one open order per
  (caller, recipient), SEP-10 sign-in on the web, and buyer limits that start at 100 USDC. A production version would
  add a small buyer deposit. Seller KYC and AML are out of scope for this prototype.
- **Not built yet:** passkey smart wallets (they need SEP-45 auth for contract accounts), yield on idle seller USDC
  (for example through Blend), SEP-31 payouts, and a second attestation network next to Reclaim. The k-of-n threshold
  is already in the contract for that.

## Repository

```
contracts/ramp/        Soroban escrow (Rust, soroban-sdk 30) + 20 tests
  src/lib.rs           offers, intents, fulfill, disputes, limits, fee, Reflector band, SEP-24 status
  src/proof.rs         claim digest, JSON field reader, decimal parser (pure, no_std)
  src/test.rs          signed-claim tests incl. a real Reclaim production proof
web/                   Next.js 16 app: buyer + seller UI and the SEP-1/10/24 anchor
  src/lib/anchor.ts    SEP-10 challenges, JWT, stateless SEP-24 transactions
  src/lib/quotes.ts    SEP-38 pricing from live offers
  src/lib/seal.ts      payee hash + AES-GCM sealing for the anchor
  src/lib/demoAttest.ts demo-rail attestor (Reclaim-format claims)
  scripts/             seed, smoke test, SEP-24 wallet simulator
scripts/deploy-testnet.sh   build, test, deploy, seed
```

### Run it yourself

```bash
cargo test                          # contract tests
bash scripts/deploy-testnet.sh      # needs stellar CLI identities + .secrets.env (see the script)
cd web && npm install && npm run dev
```

The server needs these environment variables:

- `ANCHOR_SECRET`: the relayer / SEP-10 signing key.
- `DEMO_ATTESTOR_KEY` and `DEMO_PROVIDER_HASH`: for the demo rail.
- `NEXT_PUBLIC_CONTRACT_ID`.
- `HOME_DOMAIN`: in production.
- Optional: `RECLAIM_APP_ID`, `RECLAIM_APP_SECRET`, `RECLAIM_PROVIDER_<RAIL>`.

Built for the Build Your Bridge hackathon (December 2026).

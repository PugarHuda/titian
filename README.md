# Titian

**Get USDC with the bank app you already use.** Titian is a peer-to-peer USDC anchor on Stellar. Sellers lock USDC in
a Soroban escrow. A buyer pays a seller with an ordinary bank transfer, proves the transfer with a zkTLS attestation,
and the contract checks that proof on-chain before it releases the USDC. To any Stellar wallet, Titian looks like a
normal SEP-24 anchor. The money behind it comes from people instead of a licensed company.

*Titian* is Indonesian for the narrow plank bridge you cross a river on.

- Live app: https://titian-six.vercel.app (Stellar testnet)
- Escrow contract: [`CDUUNZ6JZY4E6OXAZG5S3OJNYHZO2FT7UK2JO6AJI7E4WDW243BFQOYN`](https://stellar.expert/explorer/testnet/contract/CDUUNZ6JZY4E6OXAZG5S3OJNYHZO2FT7UK2JO6AJI7E4WDW243BFQOYN)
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
   │  create_offer(USDC,       │                                     │
   │  price, rail, payee) ───▶ │ checks price vs Reflector (±3%)     │
   │                           │ ◀─── signal_intent(amount)          │  locks USDC for 1 hour
   │                           │      re-checks the price            │
   │ ◀──────────── bank transfer of the quoted fiat amount ───────── │
   │                           │ ◀─── fulfill(intent, zkTLS claim)   │
   │                           │  1. rebuilds the claim hash         │
   │                           │  2. recovers the attestor (secp256k1)│
   │                           │  3. checks amount, recipient,       │
   │                           │     currency, time, provider,       │
   │                           │     intent id, payment never reused │
   │                           │ ───── USDC ───────────────────────▶ │
```

### What the contract verifies, and why it matters

Reclaim's own Soroban verifier only checks that a witness signed *some* 32-byte digest. Whatever the caller says the
digest means is trusted, so a caller could claim that the signed payment was larger than it was. Titian's
`verify_claim` (`contracts/ramp/src/lib.rs`) does three things instead:

1. It rebuilds the digest itself: `keccak256(provider \n parameters \n context)`, then the claim message, then
   EIP-191, using Soroban's keccak and `secp256k1_recover` host functions.
2. It recovers the signer and requires that signer to be an attestor trusted **for that payment rail**. Each rail
   pins its own attestor set and its own `providerHash`.
3. Once the signature is valid, every byte of the claim is attested. Only then does it read the fields:

| Check | Stops |
|---|---|
| `providerHash` equals the rail's | a look-alike provider pointed at a server the attacker controls |
| `contextMessage` equals the intent id | copying someone's proof from the mempool into your own intent |
| recipient equals the seller's payee | paying somebody else, then claiming |
| amount ≥ fiat due, currency matches | underpaying, or paying in another currency |
| payment time ≥ intent creation | replaying an old, unrelated transfer |
| nullifier `keccak(providerHash ‖ paymentId)` is unused | settling two intents with one transfer |

The test `verifies_real_reclaim_attestor_signature` feeds the contract a **real production Reclaim proof**, signed
by live attestor `0x2448…9072`. The proof verifies, and changing one byte of it makes verification fail. So the
on-chain digest matches what Reclaim attestors actually sign.

### A stateless SEP-24 anchor

The anchor server (`web/src/app/{.well-known,auth,sep24}`) implements SEP-1, SEP-10 and SEP-24 without any database:

- SEP-24 transaction ids are HMAC-tagged, so the server can check them without storing them.
- Each deposit's status (`pending_user_transfer_start` → `completed` / `expired`) is written to the escrow contract
  under `sha256(id)`, namespaced by the anchor's address. `GET /sep24/transaction` reads it back from the chain.
- Anyone can audit every deposit this anchor has ever handled, straight from the contract.

This was tested end to end with **SDF's demo wallet**. It discovered Titian from `stellar.toml`, signed in with
SEP-10, opened the SEP-24 deposit, and showed the transfer as `completed` with the USDC in its balance:

![SDF demo wallet showing a completed Titian deposit](docs/sdf-demo-wallet-completed.png)

## Stellar features used

| Feature | Where |
|---|---|
| Soroban smart contract (escrow, intents, reputation, SEP-24 status) | `contracts/ramp` |
| Soroban host crypto: `keccak256`, `secp256k1_recover` | zkTLS claim verification |
| Reflector oracle (forex feed, `lastprice` + `decimals`) | price band on offers and intents; `fair_price` view |
| Stellar Asset Contract for Circle testnet USDC | escrow transfers |
| SEP-1 `stellar.toml`, SEP-10 web auth, SEP-24 interactive deposit | `web/src/app/.well-known`, `auth`, `sep24` |
| Classic path payments on the DEX | "Get testnet USDC" for sellers |
| Freighter | sellers sign `create_offer` and `withdraw` |

## Try it

1. **In the browser:** open https://titian-six.vercel.app, choose **Make me a testnet wallet** (or sign in with
   Freighter), reserve some USDC, then press **Send … and prove it**. The web app signs in with SEP-10 too, so an
   order can only be opened by the account that will receive the USDC. The page shows the settlement transaction and the signed transfer record.
2. **From a real Stellar wallet:** at https://demo-wallet.stellar.org, generate a keypair, choose **Add asset** with
   `USDC` and home domain `titian-six.vercel.app`, add the trustline, then pick **SEP-24 Deposit**.
3. **As a seller:** open `/sell` with Freighter on testnet. **Get 200 testnet USDC** swaps XLM on the DEX. Then
   list an offer. If your price is more than 3% from the oracle rate, the contract refuses the offer.
4. **From a script:** `node web/scripts/sep24-wallet.ts https://titian-six.vercel.app` plays the wallet side of the
   protocol (SEP-1 → SEP-10 → SEP-24 → reserve → prove → poll status).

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
- **Open risks.** Anyone can reserve liquidity and never pay. That is bounded by the 1-hour expiry and by a limit
  of one open intent per (caller, recipient). If someone opens an order through the anchor in your name, you simply
  continue that order, because it is a valid order for you. A production version would add buyer deposits or signed
  gating, as other P2P ramps do. Seller KYC and AML are out of scope for this prototype.

## Repository

```
contracts/ramp/        Soroban escrow (Rust, soroban-sdk 30) + 13 tests
  src/lib.rs           offers, intents, fulfill, Reflector band, SEP-24 status
  src/proof.rs         claim digest, JSON field reader, decimal parser (pure, no_std)
  src/test.rs          signed-claim tests incl. a real Reclaim production proof
web/                   Next.js 16 app: buyer + seller UI and the SEP-1/10/24 anchor
  src/lib/anchor.ts    SEP-10 challenges, JWT, stateless SEP-24 transactions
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

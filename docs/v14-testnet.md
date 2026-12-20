# Contract v1.4 (main) on testnet, beside the live v1.3.1 contract

Played by `scripts/v14-testnet.sh` on 2026-12-20 14:23 UTC. Contract [`CCKT5L4QIH6ES4JGHNG5MYEG4RMX5DNKCLLDGH3Y2L7WNS6ZPIM73N2V`](https://stellar.expert/explorer/testnet/contract/CCKT5L4QIH6ES4JGHNG5MYEG4RMX5DNKCLLDGH3Y2L7WNS6ZPIM73N2V),
WASM sha256 `13997a9a33201fc7…`, built from `main`. Orders expire after 120 s here so expiry can be shown.

- Admin names a three-juror panel, two votes decide: [`8766fa00…`](https://stellar.expert/explorer/testnet/tx/8766fa00df28f4915dbbdb7118e6632830232e33283cb71d4983e58bcdeea369)
- Seller lists 25 USDC (offer 0, bond 1.25 USDC): [`fbcd4aaf…`](https://stellar.expert/explorer/testnet/tx/fbcd4aaf4675b9cd74b5a7bd400064a84f9647f9eb5ce4ad965d6df57bf24259)
- Seller asks buyers for a 5% deposit (`set_buyer_deposit`): [`547cff9d…`](https://stellar.expert/explorer/testnet/tx/547cff9ddc50282283cca4c231ac1e5d2da8dba46ea0b44d5df8a499602e55d9)

## A buyer who reserves and never pays loses the deposit

- Buyer reserves 10 USDC (order 0); `deposit(0)` = {"amount":"5000000","by":"GCHIPDEOLVSZYO6QL6D25JXJTSZW27XCNW7LK4O5H2YCYKJFGCGUNC6P"}: [`d7cadb4a…`](https://stellar.expert/explorer/testnet/tx/d7cadb4a9779075318788762b62ba30233e539192bf72afd896d248bd92a382b)
- Buyer's USDC: 2.00 → 1.50 (0.50 locked as the deposit)
- Order 0 expires; a stranger cancels it and the deposit goes to the seller: [`adafde99…`](https://stellar.expert/explorer/testnet/tx/adafde991351b11e887c8256503780db9d0b71d8bf9fca5decd2b249d2feec60)
- Seller's free USDC: 3.75 → 4.25 (+0.50); the 10 USDC is back in the offer

## Juror votes stay sealed until the panel has committed

- Buyer reserves 10 USDC again (order 1), deposit locked again: [`c86a8ca8…`](https://stellar.expert/explorer/testnet/tx/c86a8ca8a67f579f6b8b5ac408a247d8d342ed6e3444b0425d0804446259fe35)
- Buyer disputes order 1: [`69de4d1f…`](https://stellar.expert/explorer/testnet/tx/69de4d1f12a50987d0b3cc9ee081feb530cd7679ad0fa8c7bec5faf2462d3323)
- v14-j1 commits sha256(juror, order, vote, salt) = `bc35cc621e9e…`: [`8f04ed5b…`](https://stellar.expert/explorer/testnet/tx/8f04ed5b2333f7b0c0da4097b076f9a74e9cd5c7ecdca46c3b72d7893b4349b9)
- v14-j1 tries to reveal before the others commit: refused (`RevealNotOpen`, error 43), nothing sent
- Public vote count while sealed: `{"buyer":[],"seller":[]}`
- v14-j2 commits sha256(juror, order, vote, salt) = `faa60dc49d49…`: [`06a724e6…`](https://stellar.expert/explorer/testnet/tx/06a724e60a60876f211307a0d813555a5abd846b0123ebd704f433645287faf6)
- v14-j3 commits sha256(juror, order, vote, salt) = `68305837f0b7…`: [`5aeb2f20…`](https://stellar.expert/explorer/testnet/tx/5aeb2f20f82d4a410c5297ea93fc659611a0ba4220172979b2e8fe1a4a12f98c)
- v14-j3 tries to reveal a different vote than it committed: refused (`BadReveal`, error 45)
- v14-j1 reveals: for the buyer: [`e2df2cec…`](https://stellar.expert/explorer/testnet/tx/e2df2cec02dd1cbdafa066a344bf6239b10078fa55d1defcacec8f06cbf5534e)
- v14-j2 reveals: for the buyer, which makes two and executes the ruling: [`7e72d51c…`](https://stellar.expert/explorer/testnet/tx/7e72d51c0b807a53aa308261aa2384aaf9668208eb476f4d9bdf52baa8beebe2)
- Buyer's USDC: 1.00 → 12.47 (the order less the fee, 1.00 from the seller's bond, and the deposit back)

## The two sides settle a dispute themselves (mediation, before any vote)

- Buyer reserves 10 USDC (order 2): [`2d7f5835…`](https://stellar.expert/explorer/testnet/tx/2d7f5835bd0e8e51a152e54b5a70076898d16bb8cb81ed83c987cf7fa1f96fde)
- Buyer disputes order 2: [`39b5b3a9…`](https://stellar.expert/explorer/testnet/tx/39b5b3a97e620cad3423226f310f4bd1f7748d1966baee3d943f2e7468eb8e4b)
- Seller proposes the buyer keeps 40% (`propose_split`): [`96d25984…`](https://stellar.expert/explorer/testnet/tx/96d25984ebb5758a3ea64561cf87b68d37a6bd65d6e2003564fd5079b873e473)
- Buyer accepts (`accept_split`): no vote, no fee, no slash; the jurors are released: [`e112c082…`](https://stellar.expert/explorer/testnet/tx/e112c082356fcb4a55bff9d45a62598fc6c3377e98064dbad9a6fabe3f3a4a7d)
- Buyer's USDC: 11.97 → 16.48 (4.00 of the order plus the 0.50 deposit back); 6.00 returned to the offer

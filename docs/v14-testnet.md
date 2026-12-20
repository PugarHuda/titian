# Contract v1.4 on testnet, beside the live v1.3.1 contract

Played by `scripts/v14-testnet.sh` on 2026-12-20 13:58 UTC. Contract [`CDHSGBY5TH5C67UD45JUHL4X6PWWJ3OQEGTU5QLJTGSD2PMDRLM6O2F5`](https://stellar.expert/explorer/testnet/contract/CDHSGBY5TH5C67UD45JUHL4X6PWWJ3OQEGTU5QLJTGSD2PMDRLM6O2F5),
WASM sha256 `f095bdc47849c5df…`, built from `main`. Orders expire after 120 s here so expiry can be shown.

- Admin names a three-juror panel, two votes decide: [`9c8c8678…`](https://stellar.expert/explorer/testnet/tx/9c8c867825a2fe48c44f418800db5029f65874a6ccab914c272b50945dc6e04e)
- Seller lists 25 USDC (offer 0, bond 1.25 USDC): [`0b1740c2…`](https://stellar.expert/explorer/testnet/tx/0b1740c2cb4855df0a0fa3ec49471b9e309f2718662fa0d6e501ce0eae8bca46)
- Seller asks buyers for a 5% deposit (`set_buyer_deposit`): [`53c9abff…`](https://stellar.expert/explorer/testnet/tx/53c9abff7a7bb4b1f79dfdde356a42c4988a1a414067ff6ed27296f63c5f3200)

## A buyer who reserves and never pays loses the deposit

- Buyer reserves 10 USDC (order 0); `deposit(0)` = {"amount":"5000000","by":"GDFG5TBQC2LMJEEC27Z767XA7UR4PEJ5UJILEWFQG6YQVQVCHCTW6XDC"}: [`80005a99…`](https://stellar.expert/explorer/testnet/tx/80005a9901e11bbc1dc0c455ac1163a5a0700a33bac11c23bbcf80ef84ab04a5)
- Buyer's USDC: 2.00 → 1.50 (0.50 locked as the deposit)
- Order 0 expires; a stranger cancels it and the deposit goes to the seller: [`fd115e79…`](https://stellar.expert/explorer/testnet/tx/fd115e79e669ae030b8e29880e6590db97b904ef2fe91e6cbc48010ca18e7603)
- Seller's free USDC: 3.75 → 4.25 (+0.50); the 10 USDC is back in the offer

## Juror votes stay sealed until the panel has committed

- Buyer reserves 10 USDC again (order 1), deposit locked again: [`3740523b…`](https://stellar.expert/explorer/testnet/tx/3740523bda30168fdafd0d11788776d6935e4994690103b48c03b32354a9ab45)
- Buyer disputes order 1: [`bbcc6d97…`](https://stellar.expert/explorer/testnet/tx/bbcc6d97b7b7c1963ef154e3dc6129cdd77d6eecdd55ff22bf6361226989e04f)
- v14-j1 commits sha256(juror, order, vote, salt) = `0282f0ad8bc5…`: [`3a44cb83…`](https://stellar.expert/explorer/testnet/tx/3a44cb83ddf4ff1472f7c5c18ad7bf4c17d8bfb6b75accc4e1dc6c915c485834)
- v14-j1 tries to reveal before the others commit: refused (`RevealNotOpen`, error 43), nothing sent
- Public vote count while sealed: `{"buyer":[],"seller":[]}`
- v14-j2 commits sha256(juror, order, vote, salt) = `bd38defd0560…`: [`205daab3…`](https://stellar.expert/explorer/testnet/tx/205daab3cec03a9dd30475bf62e41fb29d006f12eebf1c0eec2ec9046732cd86)
- v14-j3 commits sha256(juror, order, vote, salt) = `0efb7cd499aa…`: [`7f6f3f97…`](https://stellar.expert/explorer/testnet/tx/7f6f3f9760feb28aa597c59256cd4aa1db44f214f59683298c50fe6d5a9c31c6)
- v14-j3 tries to reveal a different vote than it committed: refused (`BadReveal`, error 45)
- v14-j1 reveals: for the buyer: [`f1a15081…`](https://stellar.expert/explorer/testnet/tx/f1a15081ad97199232a3158832df0c216bf42a46089448f084aab9def7c902ad)
- v14-j2 reveals: for the buyer, which makes two and executes the ruling: [`66ae4e89…`](https://stellar.expert/explorer/testnet/tx/66ae4e89a4ff6982837691a0e8690facdb1b55532319d4868ea42be0f571e09a)
- Buyer's USDC: 1.00 → 12.47 (the order less the fee, 1.00 from the seller's bond, and the deposit back)

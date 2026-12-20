#!/usr/bin/env bash
# Build, deploy and seed the Titian ramp on Stellar testnet.
# Needs: stellar CLI, identities titian-admin / titian-anchor / titian-seller-* , .secrets.env
set -euo pipefail
cd "$(dirname "$0")/.."

REFLECTOR_FX=CCSSOHTBL3LEWUCBBEB5NJFC2OKFRC74OWEIJIZLRJBGAAU4VMU5NV4W   # Reflector forex feed (testnet)
USDC=$(stellar contract id asset --asset USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5 --network testnet)

cargo test -q
# WASM=<file> deploys a CI-built release (see .github/workflows/release.yml) so stellar.expert can verify it
if [ -z "${WASM:-}" ]; then stellar contract build; WASM=target/wasm32v1-none/release/titian_ramp.wasm; fi
CID=$(stellar contract deploy --wasm "$WASM" \
  --source titian-admin --network testnet --alias titian-ramp -- \
  --admin titian-admin --usdc "$USDC" --oracle "$REFLECTOR_FX" --band_bps 300 --intent_ttl 3600)
echo "contract: $CID"
# keep the code and the instance alive well past judging (testnet max is about 180 days)
stellar contract extend --wasm "$WASM" --ledgers-to-extend 3000000 --source titian-admin --network testnet
stellar contract extend --id "$CID" --ledgers-to-extend 3000000 --source titian-admin --network testnet
(cd web && node scripts/seed.mjs "$CID")
echo "NEXT_PUBLIC_CONTRACT_ID=$CID"

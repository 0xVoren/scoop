#!/usr/bin/env bash
# Foundry deps live in contracts/lib, which is gitignored and not a gitlink.
# CI checkout therefore has no forge-std or OpenZeppelin. Tags match contracts/foundry.lock.
set -euo pipefail
cd "$(dirname "$0")/../contracts"

if [[ -f lib/forge-std/src/Test.sol && -f lib/openzeppelin-contracts/contracts/token/ERC20/IERC20.sol ]]; then
  exit 0
fi

rm -rf lib/forge-std lib/openzeppelin-contracts
forge install foundry-rs/forge-std@v1.17.0 OpenZeppelin/openzeppelin-contracts@v5.6.1 --no-git --shallow

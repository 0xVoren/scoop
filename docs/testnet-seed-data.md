# Scoop testnet seed data

**Date:** 2026-11-29 (BSC batch); Solana batch 2026-11-23  
**Author:** 0xVoren  
**Program (Solana devnet):** `FC9im2jkXhYciLgvEMTgrmvmKMPFkehyM1g3EEnUrpHT`  
**Authority (no private keys in this doc):** `KKjheWGV6VH12Jy8KTjyY4yeHHJAeyGYfkyKrkzD8bH`  
**Solana script:** `scripts/seed-solana-devnet-demo.ts`  
**BSC script:** `scripts/seed-bsc-testnet-demo.sh`

## Solana devnet raffles (primary seed batch)

| ID | Intent | On-chain | Sold | Pages |
|---|---|---|---|---|
| **20** | Selling (partial) | Selling | 3/11 | https://0xvoren.github.io/scoop/raffle/?id=20 |
| **21** | SoldOut pending draw | SoldOut | 11/11 | https://0xvoren.github.io/scoop/raffle/?id=21 |
| **22** | Drawn | Drawn | 11/11 | https://0xvoren.github.io/scoop/raffle/?id=22 |
| **23** | Expired path | Selling past deadline (UI: Expired) | 2/11 | https://0xvoren.github.io/scoop/raffle/?id=23 |

Prize per raffle: **0.01 SOL**. Authority residual after seed: **~5.74 SOL** (started ~5.88 SOL in the successful run).

### Extra from interrupted first attempt

Also on-chain (same program): `#17` Selling partial, `#18`–`#19` SoldOut. Useful extra Live inventory.

## BSC testnet raffles (2026-11-29)

Diamond: `0xfB2678ff49967B073F6537781EC3d35DE731a5DF` (Chapel / chainId 97).  
Actor / creator (public): `0xB04d2DA94991F5E6F0DE1aBE6EAC0f32fAc81aA4`  
Key source (local only): 1Password vault `buyback-vault` item `BSC-testnet-deployer` → field `PRIVATE_KEY`. Address matched. **Never paste the key into chat, docs, or git.**  
Prize per raffle: **0.001 tBNB**. Actor residual after seed: **~0.608 tBNB** (was ~0.615).  
`nextOrderId` after seed: **22**. BscScan Diamond: https://testnet.bscscan.com/address/0xfB2678ff49967B073F6537781EC3d35DE731a5DF

| ID | Intent | On-chain | Sold | Pages (switch UI to BSC) | Key txs |
|---|---|---|---|---|---|
| **18** | Selling (partial) | Selling | 3/11 | https://0xvoren.github.io/scoop/raffle/?id=18 | [create](https://testnet.bscscan.com/tx/0x3886b0585ce8db27d22d4bdb1f622964bc09a9fe972911459977a9b11e08b6c2) · [buy](https://testnet.bscscan.com/tx/0x080307db45557ed5258b4bf43b89e974e6b727ca831f6e3126cb1ab1cdfd47c1) |
| **19** | SoldOut pending draw | SoldOut | 11/11 | https://0xvoren.github.io/scoop/raffle/?id=19 | [create](https://testnet.bscscan.com/tx/0x040a974922e14428a67c70fb9f2f9e8321086e616437a818f6377fac34d6311b) · [buy](https://testnet.bscscan.com/tx/0x7e21bf2164d3b9200eec1418003076e1760ee2839fc8be86b0cdc670b1ca20a5) |
| **20** | Drawn | Drawn | 11/11 | https://0xvoren.github.io/scoop/raffle/?id=20 | [create](https://testnet.bscscan.com/tx/0x378a0c8fbb2508fa6c4b599c0159668e5b602d8d335ffb9d8cb7575cf772d194) · [buy](https://testnet.bscscan.com/tx/0x1ec2cd072c364b6d3b113d4ea0ee9a9c00829ce0b0d1be6b8afce671b1820641) · [draw](https://testnet.bscscan.com/tx/0xf577d9dc4b3a9fcbb5b22afe98673d60fe76d9350913c08ca1faf6052e23680b) |
| **21** | Expired path | Selling past deadline (UI: Expired) | 2/11 | https://0xvoren.github.io/scoop/raffle/?id=21 | [create](https://testnet.bscscan.com/tx/0xa9b95fa963f604542cbd5fd2845172ccfa28e3f9074a10bd78fdd4be7ad0f04f) · [buy](https://testnet.bscscan.com/tx/0x62092f18b544b364c293a15a3f704da9e56291aa919307dc0c2bd59e1c164581) |

Pages already targets this Diamond via `NEXT_PUBLIC_SCOOP_DIAMOND`; no frontend redeploy required for listing. Open the site, switch chain to **BSC Testnet**, then use the links above.

Prior e2e / keeper orders (`#1`–`#17`) remain on the same Diamond.

## Re-run

```bash
# Solana
cd keeper
NODE_PATH="$(pwd)/node_modules" pnpm exec tsx --tsconfig ../scripts/tsconfig.json \
  ../scripts/seed-solana-devnet-demo.ts

# BSC — load PRIVATE_KEY from 1Password / local env first (do not echo)
cd /Users/zhangxiaotong/Code/active/scoop
export DIAMOND_ADDRESS=0xfB2678ff49967B073F6537781EC3d35DE731a5DF
export BSC_TESTNET_RPC_URL=https://bsc-testnet-rpc.publicnode.com
bash scripts/seed-bsc-testnet-demo.sh
```

Do not paste key material into chat or docs.

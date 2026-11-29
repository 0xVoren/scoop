#!/usr/bin/env bash
# Seed BSC testnet demo raffles in varied states for UI / listing.
#
# States (mirrors scripts/seed-solana-devnet-demo.ts):
#   - Selling (partial fills)
#   - SoldOut (pending draw)
#   - Drawn
#   - Expired path (short deadline, leave Selling past deadline — UI shows Expired)
#
# Usage:
#   export PRIVATE_KEY=0x...   # funded tBNB; e.g. 1Password buyback-vault / BSC-testnet-deployer
#   export DIAMOND_ADDRESS=0xfB2678ff49967B073F6537781EC3d35DE731a5DF
#   export BSC_TESTNET_RPC_URL=https://bsc-testnet-rpc.publicnode.com
#   bash scripts/seed-bsc-testnet-demo.sh
#
# Optional: PRIZE_WEI (default 0.001 tBNB), RESULTS_JSON, EXPIRED_PAD_SEC
# Secrets: never commit / never write into Agent Store / never echo PRIVATE_KEY.

set -euo pipefail

export PATH="${HOME}/.foundry/bin:${PATH}"

RPC="${BSC_TESTNET_RPC_URL:-${BSC_RPC:-https://bsc-testnet-rpc.publicnode.com}}"
D="${DIAMOND_ADDRESS:?set DIAMOND_ADDRESS}"
[[ -n "${PRIVATE_KEY:-}" ]] || { echo "BLOCKER: set PRIVATE_KEY"; exit 2; }

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RESULTS_JSON="${RESULTS_JSON:-$ROOT/scripts/seed-bsc-testnet-demo.result.json}"
EXPLORER_TX="https://testnet.bscscan.com/tx"
EXPLORER_ADDR="https://testnet.bscscan.com/address"
PAGES_BASE="https://0xvoren.github.io/scoop/raffle/?id="
ZERO=0x0000000000000000000000000000000000000000
PRIZE="${PRIZE_WEI:-1000000000000000}" # 0.001 tBNB
PRICE=$((PRIZE / 10))
COST3=$((PRICE * 3))
COST2=$((PRICE * 2))
COST11=$((PRICE * 11))
EXPIRED_PAD_SEC="${EXPIRED_PAD_SEC:-90}"

A0="$(cast wallet address --private-key "$PRIVATE_KEY")"

# Public RPC can timeout; retry and only emit the tx hash on stdout.
send_hash() {
  local label="$1"; shift
  local pk="$1"; shift
  local n=0
  local out err
  err="$(mktemp)"
  while true; do
    n=$((n + 1))
    echo "  attempt $n: $label" >&2
    if out="$(cast send "$@" --private-key "$pk" --rpc-url "$RPC" --json --timeout 180 2>"$err")"; then
      python3 -c 'import json,sys; print(json.load(sys.stdin)["transactionHash"])' <<<"$out"
      rm -f "$err"
      return 0
    fi
    echo "  FAIL $label: $(head -c 240 "$err")" >&2
    if (( n >= 4 )); then
      rm -f "$err"
      echo "BLOCKER: $label failed after $n attempts" >&2
      return 1
    fi
    sleep 8
  done
}

next_id() { cast call "$D" "nextOrderId()(uint256)" --rpc-url "$RPC"; }

# getRaffle fields (1-indexed via sed): 7=soldShares 9=drawDelayBlocks 10=soldOutBlock 15=status
raffle_field() {
  cast call "$D" \
    "getRaffle(uint256)(address,address,address,uint128,uint128,uint32,uint32,uint64,uint32,uint64,uint64,uint32,uint32,uint32,uint8,bool,bool,bool)" \
    "$1" --rpc-url "$RPC" | sed -n "$(($2 + 1))p" | awk '{print $1}'
}

status_name() {
  case "$1" in
    0) echo Selling ;;
    1) echo SoldOut ;;
    2) echo Drawn ;;
    3) echo Expired ;;
    *) echo "Unknown($1)" ;;
  esac
}

wait_blocks_past() {
  local target="$1"
  local label="${2:-wait}"
  while true; do
    local head
    head="$(cast block-number --rpc-url "$RPC")"
    if (( head > target )); then
      echo "  $label head=$head > $target"
      return 0
    fi
    echo "  … $label head=$head need>$target"
    sleep 3
  done
}

wait_unix_past() {
  local target="$1"
  local label="${2:-deadline}"
  while true; do
    local ts
    ts="$(cast block --rpc-url "$RPC" --field timestamp)"
    if (( ts > target )); then
      echo "  $label chain_ts=$ts > $target"
      return 0
    fi
    echo "  … $label chain_ts=$ts need>$target"
    sleep 5
  done
}

BAL0="$(cast balance "$A0" --rpc-url "$RPC")"
BAL0_ETH="$(cast --from-wei "$BAL0")"
echo "== seed BSC testnet demo =="
echo "diamond=$D rpc=$RPC"
echo "actor=$A0 balance=${BAL0_ETH} tBNB"
echo "prize=$PRIZE price=$PRICE"

CHAIN_ID="$(cast chain-id --rpc-url "$RPC")"
[[ "$CHAIN_ID" == "97" ]] || { echo "BLOCKER: expected chainId 97, got $CHAIN_ID"; exit 2; }

# Budget: 4 prizes + buys (3+11+11+2) + gas buffer
NEED_WEI=$(( PRIZE * 4 + COST3 + COST11 + COST11 + COST2 + 50000000000000000 ))
if (( BAL0 < NEED_WEI )); then
  echo "BLOCKER: need ≥ $(cast --from-wei "$NEED_WEI") tBNB (have ${BAL0_ETH})"
  exit 2
fi

DEADLINE_LONG=$(( $(date +%s) + 86400 ))
ROWS_TMP="$(mktemp)"
trap 'rm -f "$ROWS_TMP"' EXIT

append_row() {
  # id intent status sold deadline create_tx buy_tx draw_tx
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$@" >> "$ROWS_TMP"
}

# ── 1) Selling (partial) ─────────────────────────────────────
echo "-- Selling (partial) --"
CREATE_TX="$(send_hash "selling-create" "$PRIVATE_KEY" "$D" \
  "createRaffle(address,address,uint128,uint128,uint32,uint64,uint32)" \
  "$ZERO" "$ZERO" "$PRIZE" "$PRICE" 11 "$DEADLINE_LONG" 5 --value "$PRIZE")"
OID_SELL=$(( $(next_id) - 1 ))
BUY_TX="$(send_hash "selling-buy" "$PRIVATE_KEY" "$D" "buyShares(uint256,uint32)" "$OID_SELL" 3 --value "$COST3")"
ST="$(raffle_field "$OID_SELL" 14)"
SOLD="$(raffle_field "$OID_SELL" 6)"
DL="$(raffle_field "$OID_SELL" 7)"
[[ "$ST" == "0" ]] || { echo "ERROR: expected Selling got $ST"; exit 1; }
echo "  oid=$OID_SELL sold=$SOLD/11 status=$(status_name "$ST") create=$CREATE_TX buy=$BUY_TX"
append_row "$OID_SELL" "Selling (partial)" "$(status_name "$ST")" "$SOLD/11" "$DL" "$CREATE_TX" "$BUY_TX" ""

# ── 2) SoldOut (pending draw) ────────────────────────────────
echo "-- SoldOut (pending draw) --"
CREATE_TX="$(send_hash "soldout-create" "$PRIVATE_KEY" "$D" \
  "createRaffle(address,address,uint128,uint128,uint32,uint64,uint32)" \
  "$ZERO" "$ZERO" "$PRIZE" "$PRICE" 11 "$DEADLINE_LONG" 5 --value "$PRIZE")"
OID_SO=$(( $(next_id) - 1 ))
BUY_TX="$(send_hash "soldout-buy" "$PRIVATE_KEY" "$D" "buyShares(uint256,uint32)" "$OID_SO" 11 --value "$COST11")"
ST="$(raffle_field "$OID_SO" 14)"
SOLD="$(raffle_field "$OID_SO" 6)"
DL="$(raffle_field "$OID_SO" 7)"
[[ "$ST" == "1" ]] || { echo "ERROR: expected SoldOut got $ST"; exit 1; }
echo "  oid=$OID_SO sold=$SOLD/11 status=$(status_name "$ST") create=$CREATE_TX buy=$BUY_TX"
append_row "$OID_SO" "SoldOut pending draw" "$(status_name "$ST")" "$SOLD/11" "$DL" "$CREATE_TX" "$BUY_TX" ""

# ── 3) Drawn ─────────────────────────────────────────────────
echo "-- Drawn --"
CREATE_TX="$(send_hash "drawn-create" "$PRIVATE_KEY" "$D" \
  "createRaffle(address,address,uint128,uint128,uint32,uint64,uint32)" \
  "$ZERO" "$ZERO" "$PRIZE" "$PRICE" 11 "$DEADLINE_LONG" 5 --value "$PRIZE")"
OID_DR=$(( $(next_id) - 1 ))
BUY_TX="$(send_hash "drawn-buy" "$PRIVATE_KEY" "$D" "buyShares(uint256,uint32)" "$OID_DR" 11 --value "$COST11")"
SO_BLK="$(raffle_field "$OID_DR" 9)"
DELAY="$(raffle_field "$OID_DR" 8)"
ELIG=$((SO_BLK + DELAY))
wait_blocks_past "$ELIG" "draw-delay"
DRAW_TX="$(send_hash "drawn-draw" "$PRIVATE_KEY" "$D" "draw(uint256)" "$OID_DR")"
ST="$(raffle_field "$OID_DR" 14)"
SOLD="$(raffle_field "$OID_DR" 6)"
DL="$(raffle_field "$OID_DR" 7)"
[[ "$ST" == "2" ]] || { echo "ERROR: expected Drawn got $ST"; exit 1; }
echo "  oid=$OID_DR sold=$SOLD/11 status=$(status_name "$ST") create=$CREATE_TX buy=$BUY_TX draw=$DRAW_TX"
append_row "$OID_DR" "Drawn" "$(status_name "$ST")" "$SOLD/11" "$DL" "$CREATE_TX" "$BUY_TX" "$DRAW_TX"

# ── 4) Expired path (short deadline) ─────────────────────────
echo "-- Expired path (short deadline) --"
CHAIN_TS="$(cast block --rpc-url "$RPC" --field timestamp)"
DEADLINE_EXP=$(( CHAIN_TS + EXPIRED_PAD_SEC ))
CREATE_TX="$(send_hash "expire-create" "$PRIVATE_KEY" "$D" \
  "createRaffle(address,address,uint128,uint128,uint32,uint64,uint32)" \
  "$ZERO" "$ZERO" "$PRIZE" "$PRICE" 11 "$DEADLINE_EXP" 5 --value "$PRIZE")"
OID_EX=$(( $(next_id) - 1 ))
BUY_TX="$(send_hash "expire-buy" "$PRIVATE_KEY" "$D" "buyShares(uint256,uint32)" "$OID_EX" 2 --value "$COST2")"
echo "  oid=$OID_EX deadline=$DEADLINE_EXP waiting past deadline…"
wait_unix_past "$DEADLINE_EXP" "expire-deadline"
ST="$(raffle_field "$OID_EX" 14)"
SOLD="$(raffle_field "$OID_EX" 6)"
DL="$(raffle_field "$OID_EX" 7)"
# On-chain stays Selling until refund/recoverPrize; UI treats past-deadline as Expired
echo "  oid=$OID_EX sold=$SOLD/11 chain_status=$(status_name "$ST") (UI: Expired) create=$CREATE_TX buy=$BUY_TX"
append_row "$OID_EX" "Expired path (UI Expired; on-chain Selling past deadline)" \
  "Selling@chain / Expired@ui" "$SOLD/11" "$DL" "$CREATE_TX" "$BUY_TX" ""

BAL1="$(cast balance "$A0" --rpc-url "$RPC")"
BAL1_ETH="$(cast --from-wei "$BAL1")"

python3 - "$RESULTS_JSON" "$D" "$A0" "$PRIZE" "$BAL0_ETH" "$BAL1_ETH" "$ROWS_TMP" <<'PY'
import json, sys, datetime
path, diamond, actor, prize, bal0, bal1, rows_path = sys.argv[1:8]
rows = []
with open(rows_path) as f:
    for line in f:
        line = line.rstrip("\n")
        if not line:
            continue
        oid, intent, status, sold, deadline, create_tx, buy_tx, draw_tx = line.split("\t")
        txs = []
        for label, h in (("create", create_tx), ("buy", buy_tx), ("draw", draw_tx)):
            if h:
                txs.append({"step": label, "hash": h, "url": f"https://testnet.bscscan.com/tx/{h}"})
        rows.append({
            "id": oid,
            "intent": intent,
            "status": status,
            "sold": sold,
            "deadlineUnix": deadline,
            "explorer": f"https://testnet.bscscan.com/address/{diamond}",
            "pages": f"https://0xvoren.github.io/scoop/raffle/?id={oid}",
            "txs": txs,
        })
out = {
    "chain": "bsc-testnet",
    "chainId": 97,
    "diamond": diamond,
    "actor": actor,
    "seededAt": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    "prizeWei": prize,
    "balanceBeforeTbnb": bal0,
    "balanceAfterTbnb": bal1,
    "raffles": rows,
}
with open(path, "w") as f:
    json.dump(out, f, indent=2)
    f.write("\n")
print(f"wrote {path}")
for r in rows:
    print(f"#{r['id']}  {r['intent']}  {r['sold']}  {r['pages']}")
print(f"actor residual: {bal1} tBNB (was {bal0})")
PY

echo "OK seeded 4 BSC testnet raffles"

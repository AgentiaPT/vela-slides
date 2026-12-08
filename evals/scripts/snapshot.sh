#!/usr/bin/env bash
# snapshot.sh — wrapper for ccusage snapshots (no elevated permissions needed)
# Usage:
#   bash evals/scripts/snapshot.sh before
#   bash evals/scripts/snapshot.sh after [--json]

EVAL_DIR="$(cd "$(dirname "$0")/.." && pwd)"
# Scratch dir shared with run.sh and snapshot.py. Override with VELA_EVAL_TMP.
EVAL_TMP="${VELA_EVAL_TMP:-${TMPDIR:-/tmp}/vela-evals}"
mkdir -p "$EVAL_TMP"
CCUSAGE=$(find "$EVAL_TMP/.npm-cache/_npx" -name "ccusage" -path "*/node_modules/.bin/*" 2>/dev/null | head -1)
DT=$(date +%Y%m%d)
RAW="$EVAL_TMP/ccusage_raw.json"

if [ -z "$CCUSAGE" ]; then
    echo "ccusage not found" >&2; exit 1
fi

# Fetch once to temp file
$CCUSAGE session --json --since "$DT" 2>/dev/null > "$RAW"

# Pipe to Python
cat "$RAW" | VELA_EVAL_TMP="$EVAL_TMP" python3 "$EVAL_DIR/scripts/snapshot.py" "$@"

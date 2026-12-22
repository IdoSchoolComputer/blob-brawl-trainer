#!/usr/bin/env bash
# Pushes a copy of the run folder to the orphan branch "state". Used every 30 minutes during training, so a crash loses at most 30 minutes.
# Usage: save-state.sh <run dir> <repo> <token> [branch=state]
set -u
SNAP=$(mktemp -d)
cp -r "$1"/. "$SNAP"/ 2>/dev/null
# skip if state.json is missing or was caught half-written
node -e 'JSON.parse(require("fs").readFileSync(process.argv[1]+"/state.json"))' "$SNAP" 2>/dev/null || { echo "state.json not readable, skipping"; exit 0; }
cd "$SNAP" && rm -rf .git
git init -q -b "${4:-state}" && git config user.name trainer && git config user.email trainer@users.noreply.github.com
git add -A && git commit -qm "state $(date -u +%FT%TZ)"
git push -f "https://x-access-token:$3@github.com/$2" "${4:-state}" && echo "state saved $(date -u +%T)"

#!/usr/bin/env bash
# Moves the BSP-1 submodule to a newer commit, rebuilds the wasm core and runs the checks.
#
#   scripts/update-bsp1.sh               latest commit on BSP-1's default branch (origin/HEAD)
#   scripts/update-bsp1.sh <ref>         a branch, tag or commit of BSP-1
#   scripts/update-bsp1.sh --local       whatever ../BSP-1 (your working copy) has checked out,
#                                        to try unpushed BSP-1 work before pushing it
#
# Afterwards `git diff --submodule` shows the BSP-1 commits the web app picked up. Commit the
# submodule bump together with any web changes those commits needed.
set -euo pipefail
cd "$(dirname "$0")/.."

REF="${1:-}"
if [ -n "$(git -C BSP-1 status --porcelain)" ]; then
  echo "BSP-1 submodule has uncommitted changes; commit them in BSP-1 (or stash) first:" >&2
  git -C BSP-1 status --short >&2
  exit 1
fi

if [ "$REF" = "--local" ]; then
  LOCAL="$(cd .. && pwd)/BSP-1"
  [ -d "$LOCAL/.git" ] || { echo "no BSP-1 checkout at $LOCAL" >&2; exit 1; }
  git -C BSP-1 fetch --quiet "$LOCAL" HEAD
  git -C BSP-1 checkout --quiet FETCH_HEAD
else
  git -C BSP-1 fetch --quiet origin
  git -C BSP-1 checkout --quiet "${REF:-origin/HEAD}"
fi

echo "→ BSP-1 now at $(git -C BSP-1 log -1 --format='%h %s')"
git --no-pager diff --submodule=log BSP-1 || true

scripts/build-core.sh
(cd web && npm run check)
echo "✓ BSP-1 updated, core rebuilt, checks pass. Run 'npm --prefix web run dev' to try it."

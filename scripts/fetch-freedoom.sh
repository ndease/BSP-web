#!/usr/bin/env bash
# Downloads Freedoom: Phase 2 (BSD-3-Clause) into web/public/play/ as the play-test IWAD.
# The WAD is ~28 MB, so it is fetched, not committed. Re-running is a no-op once present.
#
#   scripts/fetch-freedoom.sh
set -euo pipefail
cd "$(dirname "$0")/.."

VERSION=0.13.0
SHA256=3f9b264f3e3ce503b4fb7f6bdcb1f419d93c7b546f4df3e874dd878db9688f59
URL="https://github.com/freedoom/freedoom/releases/download/v$VERSION/freedoom-$VERSION.zip"
OUT=web/public/play

if [ -f "$OUT/freedoom2.wad" ] && [ "$(cat "$OUT/freedoom-version.txt" 2>/dev/null)" = "$VERSION" ]; then
  echo "Freedoom $VERSION already in $OUT"; exit 0
fi

TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
echo "→ Downloading Freedoom $VERSION"
curl -fsSL -o "$TMP/freedoom.zip" "$URL"
echo "$SHA256  $TMP/freedoom.zip" | shasum -a 256 -c - >/dev/null \
  || { echo "checksum mismatch for $URL" >&2; exit 1; }

mkdir -p "$OUT"
unzip -o -j -q "$TMP/freedoom.zip" "freedoom-$VERSION/freedoom2.wad" "freedoom-$VERSION/COPYING.txt" "freedoom-$VERSION/CREDITS.txt" -d "$TMP/x"
mv "$TMP/x/freedoom2.wad" "$OUT/freedoom2.wad"
mv "$TMP/x/COPYING.txt" "$OUT/FREEDOOM-COPYING.txt"
mv "$TMP/x/CREDITS.txt" "$OUT/FREEDOOM-CREDITS.txt"
echo "$VERSION" > "$OUT/freedoom-version.txt"
echo "→ $OUT/freedoom2.wad"

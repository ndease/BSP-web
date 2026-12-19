#!/usr/bin/env bash
# Builds the Swift core (BSP-1's BSPCore + core/) to WebAssembly and copies it into the web app.
#
#   scripts/build-core.sh            release build → web/public/bsp-core.wasm
#   scripts/build-core.sh debug      debug build (faster to compile, much slower to run)
#
# Needs the swift.org toolchain and the matching Swift SDK for WebAssembly; see README.md.
set -euo pipefail
cd "$(dirname "$0")/.."

CONFIG="${1:-release}"
SWIFT_VERSION="$(cat .swift-version)"
SDK="swift-${SWIFT_VERSION}-RELEASE_wasm"

if [ -x "$HOME/.swiftly/bin/swiftly" ] && ! swift --version 2>/dev/null | grep -q "swift-${SWIFT_VERSION}-RELEASE"; then
  export PATH="$HOME/.swiftly/bin:$PATH"
fi

if [ ! -f BSP-1/Package.swift ]; then
  echo "BSP-1 submodule missing; run: git submodule update --init" >&2
  exit 1
fi

echo "→ Building BSPCore + bridge ($CONFIG) with $SDK"
(cd core && swift build --swift-sdk "$SDK" -c "$CONFIG" --product BSPWeb -Xlinker --strip-all)

OUT=web/public/bsp-core.wasm
mkdir -p web/public
cp "core/.build/$CONFIG/BSPWeb.wasm" "$OUT"
if command -v wasm-opt >/dev/null 2>&1 && [ "$CONFIG" = release ]; then
  echo "→ wasm-opt -Os"
  wasm-opt -Os --enable-bulk-memory --enable-sign-ext --enable-nontrapping-float-to-int "$OUT" -o "$OUT"
fi
echo "→ $OUT ($(du -h "$OUT" | cut -f1)), BSP-1 at $(git -C BSP-1 rev-parse --short HEAD)"
git -C BSP-1 rev-parse --short HEAD > web/public/bsp1-version.txt

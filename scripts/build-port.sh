#!/usr/bin/env bash
# Builds the play-test engine (Dwasm: PrBoom+/PrBoomX for the browser, GPL-2.0-or-later) to
# WebAssembly and copies it into web/public/play/.
#
#   scripts/build-port.sh
#
# Needs CMake, a native C compiler with SDL2 (for the engine's own prboomx.wad), and the
# Emscripten SDK (~/emsdk, or $EMSDK). See README.md. Build output stays inside the
# ports/dwasm submodule (build/, build_native/, wasm/fs/prboomx.wad), which git ignores.
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
PORT="$ROOT/ports/dwasm"
OUT="$ROOT/web/public/play"

[ -f "$PORT/CMakeLists.txt" ] || { echo "Dwasm submodule missing; run: git submodule update --init" >&2; exit 1; }

if ! command -v emcc >/dev/null 2>&1; then
  # shellcheck disable=SC1091
  source "${EMSDK:-$HOME/emsdk}/emsdk_env.sh" >/dev/null 2>&1 \
    || { echo "Emscripten not found; install emsdk (see README.md)" >&2; exit 1; }
fi
JOBS="$(getconf _NPROCESSORS_ONLN 2>/dev/null || echo 4)"

echo "→ Native build of prboomx.wad (the engine's internal resources)"
cmake -S "$PORT" -B "$PORT/build_native" -DCMAKE_BUILD_TYPE=Release -DBUILD_GL=OFF >/dev/null
cmake --build "$PORT/build_native" --target prboomwad -j "$JOBS" >/dev/null
WAD="$(find "$PORT/build_native" -name 'prboomx.wad' | head -1)"
[ -n "$WAD" ] || { echo "prboomx.wad was not produced" >&2; exit 1; }
cp "$WAD" "$PORT/wasm/fs/prboomx.wad"

echo "→ Emscripten build (software renderer)"
# Dwasm's build expects to be configured from ports/dwasm/build (its link flags use ../../wasm).
(cd "$PORT" && mkdir -p build && cd build \
  && emcmake cmake .. -DCMAKE_BUILD_TYPE=Release -DBUILD_GL=OFF -DBUILD_SERVER=OFF >/dev/null \
  && emmake make -j "$JOBS" index >/dev/null)

mkdir -p "$OUT"
for f in index.js index.wasm index.data; do
  cp "$(find "$PORT/build" -name "$f" -not -path '*/CMakeFiles/*' | head -1)" "$OUT/engine${f#index}"
done
cp "$PORT/COPYING" "$OUT/ENGINE-COPYING.txt"
git -C "$PORT" rev-parse --short HEAD > "$OUT/engine-version.txt"
echo "→ $OUT: engine.js engine.wasm engine.data ($(du -ch "$OUT"/engine.* | tail -1 | cut -f1))"

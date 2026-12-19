# BSP-web

BSP-1, the Doom map editor, in the browser.

The editing engine is **BSP-1's own Swift code**. `BSPCore` comes from the [BSP-1](https://github.com/ndease/BSP-1) repository (a git submodule) and is compiled to WebAssembly. Only the UI is new: TypeScript with Preact, a 2D canvas for the map, and WebGL2 for the 3D view. A fix or feature added to `BSPCore` in BSP-1 reaches the web version with a submodule bump and a rebuild.

```
BSP-1/        git submodule: the macOS app and BSPCore (WAD I/O, nodes builder, checks, map editing)
core/         Swift package compiled to wasm
  BSPSession/   platform-neutral editor session (selection, undo, modes): a port of EditorDocument
  BSPWeb/       JSON command router + C ABI exported to JavaScript
ports/dwasm/  git submodule: Dwasm, PrBoom+ for the browser (GPL-2.0+), the play-test engine
web/          Vite + TypeScript + Preact app
scripts/      build-core.sh, build-port.sh, fetch-freedoom.sh, update-bsp1.sh
docs/         ARCHITECTURE.md: how it fits together and how to add a feature
```

## Setup

1. Get the code with its submodules:

   ```bash
   git clone --recurse-submodules <this repo>
   ```

   In an existing checkout:

   ```bash
   git submodule update --init
   ```

2. Install the swift.org toolchain (Xcode's Swift can't target wasm). Use [swiftly](https://www.swift.org/install/), and pick up the version pinned in `.swift-version`:

   ```bash
   swiftly install "$(cat .swift-version)"
   ```

3. Install the matching Swift SDK for WebAssembly:

   ```bash
   V=$(cat .swift-version); swift sdk install "https://download.swift.org/swift-$V-release/wasm-sdk/swift-$V-RELEASE/swift-$V-RELEASE_wasm.artifactbundle.tar.gz" --checksum "$(cat .swift-wasm-sdk-checksum)"
   ```

4. Install the web dependencies:

   ```bash
   cd web && npm install
   ```

5. For play-testing, install CMake, SDL2 (`brew install cmake sdl2`) and the [Emscripten SDK](https://emscripten.org/docs/getting_started/downloads.html) at the version in `.emsdk-version`, in `~/emsdk`:

   ```bash
   git clone https://github.com/emscripten-core/emsdk.git ~/emsdk && ~/emsdk/emsdk install "$(cat .emsdk-version)" && ~/emsdk/emsdk activate "$(cat .emsdk-version)"
   ```

   Then build the engine and fetch Freedoom (both go to `web/public/play/`, which git ignores):

   ```bash
   scripts/build-port.sh && scripts/fetch-freedoom.sh
   ```

## Everyday commands (from `web/`)

| Command | What it does |
| --- | --- |
| `npm run build:core` | Compile BSPCore and the bridge to `public/bsp-core.wasm` (release, ~1–2 min) |
| `npm run build:port` | Compile the play-test engine to `public/play/engine.*` (only after bumping `ports/dwasm`) |
| `npm run fetch:freedoom` | Download Freedoom: Phase 2 to `public/play/` (once) |
| `npm run dev` | Dev server at http://localhost:5173 with hot reload for the UI |
| `npm run check` | Typecheck and run the tests against the real wasm core |
| `npm run build` | Production build in `web/dist`: a static site you can host anywhere |

Rerun `build:core` after changing any Swift, either in `core/` or in `BSP-1/`. TypeScript changes reload live.

**Dev shortcut:** put WADs (or symlinks to them) in `web/dev-wads/`, which is gitignored. Then open `http://localhost:5173/?wad=DOOM2.WAD` to start with that file loaded. In the app, drop a WAD to open it, and Alt-drop one to set it as the IWAD for textures.

The tests that need an IWAD read `$BSP_TEST_IWAD` (default `~/Documents/DOOM/DOOM2.WAD`). Without one they are skipped.

## Play-testing

**▶ PLAY** in the top bar (⌘R / Ctrl+R) builds nodes and runs the current map in the browser, in [Dwasm](https://github.com/GMH-Code/Dwasm), a browser build of PrBoom+ that plays Boom and MBF maps. Alt-click, or ⌥⌘R, starts from the 3D camera. Right-click on the map and choose *Play-test from Here* to start at that spot.

**Choosing the IWAD.** The **IWAD ▾** menu in the top bar (and the welcome card) offers:

- **Freedoom: Phase 2**, free and built in.
- **My Own IWAD…**, for example DOOM2.WAD or DOOM.WAD. You can also Alt-drop the file onto the window.
- **No IWAD.**

The IWAD supplies textures in the editor and is the game PLAY runs. With No IWAD, PLAY still uses Freedoom. Your choice is remembered:

- Freedoom by name.
- Your own IWAD as a copy in the browser's IndexedDB, since a page can't reopen a file from disk. It never leaves the browser.

If you open an IWAD itself to edit its maps, that IWAD is used for both. An E1M1-style map with a Doom 2 IWAD (such as Freedoom: Phase 2) gets an offer to rename it first.

The game runs in an overlay. Click it to capture the mouse, press Esc to free the mouse, and click **BACK TO EDITOR** to stop. Each run starts a fresh copy of the engine.

## Prefabs

**MAP → Prefab Library…** lists BSP-1's built-in pieces and your own. Click one and it follows the pointer: **R** rotates, **M** mirrors, a click places it, **⌥-click** places another, and **Esc** cancels. **⌘V** picks up the clipboard the same way.

To make your own, select sectors, lines or things and choose **Save Selection as Prefab…** (MAP menu, the map's right-click menu, or the library's SAVE SELECTION button). Your prefabs are kept in this browser's storage. Use **EXPORT** in the library to back them up as a JSON file and **IMPORT…** to load them in another browser. IMPORT also accepts a prefab `.json` saved by the BSP-1 Mac app.

## Picking up BSP-1 changes

```bash
scripts/update-bsp1.sh            # latest pushed BSP-1
```

```bash
scripts/update-bsp1.sh --local    # whatever your ../BSP-1 checkout has, before you push it
```

```bash
scripts/update-bsp1.sh v1.4       # a tag, branch or commit
```

The script moves the submodule, shows the BSP-1 commits picked up, rebuilds the core and runs the checks. Commit the submodule bump. If the new BSP-1 feature needs UI, see *Adding a feature* in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## CI and the live site

`.github/workflows/ci.yml` runs on every pull request and push to `main`. It builds the native and WebAssembly cores, the play-test engine and Freedoom, then runs the checks and builds the site. Each run attaches the built site as a `bsp-web` download.

When a push to `main` passes, the `deploy` job publishes the site to GitHub Pages at **https://ndease.github.io/BSP-web/**. This needs **Settings → Pages → Source: GitHub Actions** turned on once. To try the build at that same `/BSP-web/` path locally, run `npm --prefix web run build`, then start the `pages` entry in `.claude/launch.json`, which serves it at http://localhost:4174/BSP-web/.

## Licence

GPL-3.0, same as BSP-1; see `LICENSE`.

The play-test engine is Dwasm (GPL-2.0-or-later; `ports/dwasm/COPYING`). Freedoom is BSD-3-Clause (copied to `web/public/play/FREEDOOM-COPYING.txt`). Both licences ship with the built site, and the play overlay links to them and to the engine's source.

The app's **About** dialog (status bar → GPL-3.0, or View → About) shows the copyright, the GPL notice, a link to the source and these credits. The build ships the licence as `LICENSE.txt`. The source link comes from `git remote get-url origin` at build time; set `BSP_SOURCE_URL` to override it. Until the repository has a remote, the dialog says the source is the repository the site was built from.

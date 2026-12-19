# Architecture

## The idea

All the editing logic is Swift and lives in BSP-1. The browser runs it as WebAssembly and asks it to do things by name. TypeScript only draws, routes input, and lays out panels. A new editing capability is therefore written once, in Swift, and both apps use it.

```
┌───────────────────── browser ──────────────────────┐
│  Preact UI  (web/src)                              │
│   panels/  canvas/  view3d/  editor/actions.ts     │
│        │  run('edit.flip', {})                     │
│        ▼                                           │
│  core/core.ts ── signals: state, map, catalog ...  │
│        │  JSON in / JSON out (+ binary blobs)      │
│        ▼                                           │
│  bsp-core.wasm  ◄── core/Sources/BSPWeb  (router)  │
│                     core/Sources/BSPSession        │
│                     BSP-1/Sources/BSPCore          │
│                                                    │
│  checker.worker.ts: a 2nd wasm instance for map    │
│  checks and render limits, off the main thread     │
└────────────────────────────────────────────────────┘
```

### Layers

| Layer | Where | Owns |
| --- | --- | --- |
| **BSPCore** | `BSP-1/Sources/BSPCore` | WAD I/O, map model and operations, node builder, checks, textures. Shared with the macOS app as is. |
| **BSPSession** | `core/Sources/BSPSession` | One open document: selection, mode, undo/redo, defaults, and the "edit the selection" operations. A platform-neutral port of BSP-1's `EditorDocument` and `SceneBuilder3D`. |
| **BSPWeb** | `core/Sources/BSPWeb` | The ABI (`bsp_call` etc.), `Router`, DTOs, and one line per command in `Commands.swift`. |
| **core.ts** | `web/src/core` | Loads the wasm, `run(name, args)`, and keeps the reply in Preact signals (`state`, `map`, `issues` ...). `commands.ts` types every command. |
| **UI** | `web/src/{canvas,view3d,panels,editor}` | Drawing, input, panels, and the action registry (menus, keys, shortcut list). |

### One call

`run('edit.flip', {})` → `bsp_call` → `Router` decodes the args → runs the handler → replies `{ result, state, map? }`.

- `state` comes with every reply: mode, selection, undo labels, status, revision.
- `map` comes only when the revision changed, so selection-only calls stay cheap.
- `core.ts` puts both into signals, and the canvas, inspector and 3D view redraw from them.
- Errors come back as `{ error }` and are shown in the status bar.

Large binary data, such as WAD bytes, pictures and the 3D mesh, goes through `bsp_stage` and the blob buffer, not through JSON.

## Adding a feature

Example: "Flip Linedefs", which is already in the app. Most features touch these four places, in this order.

1. **BSP-1: the operation itself.** Add the map operation to `BSPCore` and test it there (`swift test` in BSP-1). Here it is `Map.flip(linedefs:)`. The macOS app gets it too.

2. **BSPSession: the editor-level verb.** Put it in `core/Sources/BSPSession/Session+Editing.swift`, or in a new `Session+Whatever.swift`:

   ```swift
   public func flipLinedefs() {
       guard mode == .linedefs, !selection.isEmpty else { return }
       let sel = selectionSet
       edit("Flip Linedefs") { $0.flip(linedefs: sel) }   // edit() = undo step + revision bump
   }
   ```

3. **BSPWeb: register the command** in `core/Sources/BSPWeb/Commands.swift`:

   ```swift
   r.on("edit.flip") { (_: NoArgs, _) in session.flipLinedefs(); return Nothing() }
   ```

   Arguments and results are any `Codable` type. Add DTOs to `DTO.swift` if BSPCore's own types aren't Codable.

4. **TypeScript: type it and expose it.**
   - In `web/src/core/commands.ts`, add `'edit.flip': [None, null]` to `Commands` and the name to `COMMAND_NAMES`. The compiler fails if the two disagree. A test fails if Swift and TypeScript disagree.
   - In `web/src/editor/actions.ts`, add an action. It shows up in the menus, the shortcut list and the key handling:

     ```ts
     { id: 'lines.flip', title: 'Flip Linedefs', group: 'Lines', keys: ['f'],
       when: inModeWithSel('linedefs'), run: () => run('edit.flip', {}) },
     ```

   - For a new field or panel, edit `web/src/panels/Inspector.tsx`. Simple property edits need no new command: `edit.props` takes any field listed by `editableFields` in `Session+Properties.swift`.

Then run `npm run build:core`, then `npm run check`. Add a case to `web/tests/core.test.ts` when the behaviour is worth pinning.

**Rule of thumb.** If it changes the map or depends on map semantics, it belongs in Swift (BSPCore if the macOS app wants it too, otherwise BSPSession). If it is about how things look or feel in the browser, it belongs in TypeScript.

## Keeping the two apps aligned

- `BSPSession` and `SceneMesh` are ports of code that lives in BSP-1's app target (`EditorDocument`, `SceneBuilder3D`), because that code imports AppKit and SwiftUI.
  - When those files change in BSP-1, mirror the change here. The doc comments name the BSP-1 function each piece came from (`/// BSP-1: MapCanvasView.handleDrawClick`).
  - Better long-term fix: move those platform-neutral parts into BSPCore in BSP-1, so both apps call the same code and this layer gets thinner.
- `web/public/bsp1-version.txt` records the BSP-1 commit the wasm was built from. The status bar shows it.

## Play-testing

```
editor ─ run('play.prepare', {camera?}) ─► Session.playPlan (core/Sources/BSPSession/Session+Play.swift)
   │          picks the IWAD, checks the map name can be warped to, builds the test PWAD
   ▼
play/play.ts ─ IWAD bytes (the open document, the set IWAD, or fetched play/freedoom2.wad)
   ▼
play/PlayOverlay.tsx ─ <iframe src="play/index.html"> ─ postMessage {iwad, pwad, args}
   ▼
public/play/index.html ─ writes /<iwad> and /bsp-test.wad into the engine's file system,
                         loads engine.js with  -iwad … -file /bsp-test.wad -skill 4 -warp N
```

- **The engine** is the `ports/dwasm` submodule, compiled by `scripts/build-port.sh`.
  - It uses Dwasm's own CMake build with `BUILD_GL=OFF` (the software renderer, so no GL4ES).
  - It needs a native build of the engine's `prboomx.wad` first, which needs SDL2.
  - The outputs are renamed `engine.*`. The play page maps the names back with `locateFile`.
- **One iframe per run.** An Emscripten program can't restart cleanly in place, so closing the overlay throws the iframe away. The engine's quit (`Module.softExit`) closes it too.
- **Same rules as BSP-1.** `Session+Play.swift` ports `EditorDocument.testPlay`: skill 4, `-warp` for MAPxx/ExMy, a rename offer for names the game can't reach, and player 1 moved to the 3D camera in the test copy only.
- **To update the engine**, move the submodule to a newer commit, then run `scripts/build-port.sh`:

  ```bash
  git -C ports/dwasm pull
  ```

  If Dwasm changes the `Module` hooks its C code calls (`src/WASM/wasm_io.c`), mirror them in `public/play/index.html`.

## BSP-1 portability

BSPCore builds for WASI with two small `#if os(WASI)` guards:

- `RenderLimits` runs its chunks serially, because there is no Dispatch.
- `WadFile.write` writes the file directly, without `.atomic`.

These live in BSP-1 itself. Keep new BSPCore code portable:

- Use plain Foundation.
- Don't use Dispatch, threads, AppKit, or `FileManager` tricks.
- Gate anything platform-specific with `#if canImport(...)` or `#if os(WASI)`.

`core` also builds natively (`cd core && swift build`), which is the quickest way to catch Swift errors.

## Size

The release wasm is ~52 MB (~19 MB gzipped). Almost all of it is Foundation's ICU data.

Moving BSPCore to `FoundationEssentials` would bring it to roughly 13 MB (~4 MB gzipped). That requires replacing `String(format:)`, `NSString`, `NSLock` and `trimmingCharacters(in:)` in BSP-1.

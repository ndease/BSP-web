import { useEffect, useRef, useState } from 'preact/hooks'
import { state, openFile, flash } from './core/core'
import { useOwnIWAD, useFreedoom } from './editor/iwad'
import { ui } from './editor/store'
import { actionForEvent } from './editor/actions'
import { MapCanvasController } from './canvas/controller'
import { Inspector } from './panels/Inspector'
import { TopBar, ShapeBar, IssuesPanel, StatusBar, ContextMenu, FileInputs } from './panels/Chrome'
import { Dialogs } from './panels/Dialogs'
import { PlayOverlay } from './play/PlayOverlay'
import { playing, renameOffer } from './play/play'
import { View3D } from './view3d/View3D'

function MapCanvas({ onController }: { onController: (c: MapCanvasController | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = new MapCanvasController(ref.current!)
    onController(c)
    return () => { onController(null); c.dispose() }
  }, [])
  return <canvas class="map" ref={ref} tabIndex={0} />
}

export function App() {
  const controller = useRef<MapCanvasController | null>(null)
  const [dropping, setDropping] = useState(false)
  const [dismissed, setDismissed] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t?.closest('input, textarea, select') || ui.dialog.value || playing.value || renameOffer.value) return
      if (ui.show3D.value) return   // the 3D view handles its own keys
      if (controller.current?.handleKey(e)) { e.preventDefault(); return }
      const a = actionForEvent(e)
      if (a) { e.preventDefault(); a.run() }
    }
    window.addEventListener('keydown', onKey)
    const beforeUnload = (e: BeforeUnloadEvent) => { if (state.value?.dirty) e.preventDefault() }
    window.addEventListener('beforeunload', beforeUnload)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('beforeunload', beforeUnload) }
  }, [])

  const onDrop = async (e: DragEvent) => {
    const files = [...(e.dataTransfer?.files ?? [])].filter((f) => /\.wad$/i.test(f.name))
    setDropping(false)
    if (!files.length) return
    e.preventDefault()
    // Drop an IWAD with ⌥ (or onto the IWAD hint) to use it for resources only.
    if (e.altKey) { await useOwnIWAD(files[0]); return }
    await openFile(files[0])
    if (files[1]) await useOwnIWAD(files[1])
  }

  const s = state.value
  const fresh = !dismissed && s && s.fileName === 'Untitled.wad' && !s.hasResources

  return (
    <div class="app"
      onDragOver={(e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); setDropping(true) } }}
      onDragLeave={(e) => { if (e.target === e.currentTarget) setDropping(false) }}
      onDrop={onDrop}>
      <FileInputs />
      <TopBar />
      <ShapeBar />
      <main>
        <div class="viewport">
          <MapCanvas onController={(c) => (controller.current = c)} />
          {ui.show3D.value && <View3D />}
          {fresh && !ui.show3D.value && (
            <div class="welcome">
              <div class="label">BSP-1 · WEB</div>
              <h1>Doom level editor</h1>
              <p>Drop a WAD anywhere, or</p>
              <div class="row">
                <button class="btn primary" onClick={() => document.getElementById('open-wad')?.click()}>OPEN WAD…</button>
                <button class="btn" onClick={() => document.getElementById('open-iwad')?.click()}>USE MY IWAD…</button>
                <button class="btn" onClick={() => void useFreedoom()}>USE FREEDOOM</button>
              </div>
              <p class="hint">Textures and play-testing come from an IWAD: your own (DOOM2.WAD, DOOM.WAD…) or the free Freedoom. Opening an IWAD as the WAD gives you its maps too. Files stay in your browser; nothing is uploaded.</p>
              <button class="link" onClick={() => { setDismissed(true); flash('Press D for the draw tool · ? for shortcuts') }}>Start with the empty room</button>
              <p class="welcome-legal">© 2026 Nicholas E. Dease · Free software under the GPL-3.0 · <button class="link" onClick={() => (ui.dialog.value = 'about')}>About &amp; licences</button></p>
            </div>
          )}
          {dropping && <div class="dropzone">Drop to open · ⌥-drop to use as IWAD</div>}
        </div>
        <aside class="sidebar">
          <Inspector />
          <IssuesPanel />
        </aside>
      </main>
      <StatusBar />
      <Dialogs />
      <ContextMenu />
      <PlayOverlay />
    </div>
  )
}

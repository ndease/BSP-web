// The editor's frame: top bar, draw-shape bar, issues list, status bar, context menu and menus.

import { useState } from 'preact/hooks'
import { state, map, issues, checking, status, run, openFile, saveFile, bsp1Version } from '../core/core'
import { EDIT_MODES, type EditMode } from '../core/types'
import { ui, mode, selection, DRAW_SHAPES } from '../editor/store'
import { actions, perform, keyLabel, setMode, focusSelection } from '../editor/actions'
import { contextMenu } from '../editor/contextMenu'
import { modeColors } from '../theme'
import { playTest } from '../play/play'
import { iwadChoice, useFreedoom, useOwnIWAD, chooseOwnIWAD, clearIWAD, FREEDOOM_FILE, FREEDOOM_TITLE } from '../editor/iwad'

const short: Record<EditMode, string> = { vertices: 'VERT', linedefs: 'LINE', sectors: 'SECT', things: 'THNG' }
const keyOf: Record<EditMode, string> = { vertices: 'V', linedefs: 'L', sectors: 'S', things: 'T' }

export function FileInputs() {
  return (
    <>
      <input id="open-wad" type="file" accept=".wad,.WAD" hidden onChange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) openFile(f); (e.target as HTMLInputElement).value = '' }} />
      <input id="open-iwad" type="file" accept=".wad,.WAD" hidden onChange={(e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) void useOwnIWAD(f); (e.target as HTMLInputElement).value = '' }} />
    </>
  )
}

function Menu({ title, groups }: { title: string; groups: string[] }) {
  const [open, setOpen] = useState(false)
  return (
    <div class="menu" onMouseLeave={() => setOpen(false)}>
      <button class={`menu-title${open ? ' open' : ''}`} onClick={() => setOpen(!open)}>{title}</button>
      {open && (
        <div class="menu-list">
          {groups.map((g, gi) => (
            <div key={g}>
              {gi > 0 && <hr />}
              {actions.filter((a) => a.group === g).map((a) => {
                const enabled = a.when?.() ?? true
                return (
                  <button key={a.id} disabled={!enabled} onClick={() => { setOpen(false); perform(a.id) }}>
                    <span>{a.title}</span><span class="keys">{a.keys?.[0] ? keyLabel(a.keys[0]) : ''}</span>
                  </button>
                )
              })}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

/** Which IWAD supplies textures and runs the play-test: Freedoom, the user's own, or none. */
function IWADMenu() {
  const [open, setOpen] = useState(false)
  const s = state.value!
  const docIsIWAD = s.fileKind === 'IWAD'
  const choice = iwadChoice.value
  const label = docIsIWAD ? s.fileName : s.iwadName === FREEDOOM_FILE && choice === 'freedoom' ? 'Freedoom' : s.iwadName ?? 'none'
  const pick = (f: () => unknown) => { setOpen(false); f() }
  const mark = (on: boolean) => <span class="check">{on ? '✓' : ''}</span>
  return (
    <div class="menu iwad-menu" onMouseLeave={() => setOpen(false)}>
      <button class={`tool${open ? ' on' : ''}`} title="The IWAD that supplies textures and that PLAY runs" onClick={() => setOpen(!open)}>
        IWAD <span class="dim mono">{label}</span> ▾
      </button>
      {open && (
        <div class="menu-list right">
          {docIsIWAD && <p class="menu-note">{s.fileName} is itself an IWAD, so its textures are used and PLAY runs it.</p>}
          <button disabled={docIsIWAD} onClick={() => pick(useFreedoom)}>
            {mark(choice === 'freedoom')}<span>{FREEDOOM_TITLE}</span><span class="keys">free · built in</span>
          </button>
          <button disabled={docIsIWAD} onClick={() => pick(chooseOwnIWAD)}>
            {mark(choice === 'own')}<span>{choice === 'own' && s.iwadName ? `My IWAD: ${s.iwadName}` : 'My Own IWAD…'}</span>
            <span class="keys">{choice === 'own' ? 'change…' : 'DOOM2.WAD…'}</span>
          </button>
          <hr />
          <button disabled={docIsIWAD} onClick={() => pick(clearIWAD)}>
            {mark(choice === 'none' && !s.iwadName)}<span>No IWAD</span><span class="keys">PLAY uses Freedoom</span>
          </button>
        </div>
      )}
    </div>
  )
}

export function TopBar() {
  const s = state.value
  if (!s) return null
  return (
    <header class="topbar">
      <div class="brand"><span class="logo" />BSP-1</div>
      <Menu title="FILE" groups={['File']} />
      <Menu title="EDIT" groups={['Edit', 'Select']} />
      <Menu title="MAP" groups={['Map', 'Lines', 'Sectors', 'Things']} />
      <Menu title="VIEW" groups={['View']} />
      <div class="sep" />
      <div class="file mono" title={s.fileName}>{s.fileName}{s.dirty ? ' •' : ''}</div>
      <select class="mapsel mono" value={s.mapName} onChange={(e) => run('map.open', { name: (e.target as HTMLSelectElement).value })}>
        {s.maps.map((m) => <option key={m.name} value={m.name} disabled={m.format !== 'Doom'}>{m.name}{m.format !== 'Doom' ? ` (${m.format})` : ''}</option>)}
      </select>
      <div class="modes">
        {EDIT_MODES.map((m) => (
          <button key={m} class={`mode${s.mode === m ? ' on' : ''}`} style={{ '--mode': modeColors[m] }} title={`${m} (${keyOf[m]})`} onClick={() => setMode(m)}>
            <span class="dot" />{short[m]}
          </button>
        ))}
      </div>
      <button class={`tool${ui.drawTool.value ? ' on' : ''}`} title="Draw (D)" onClick={() => perform('tool.draw')}>DRAW</button>
      <button class={`tool${ui.show3D.value ? ' on' : ''}`} title="3D preview (`)" onClick={() => perform('view.3d')}>3D</button>
      <div class="spacer" />
      <IWADMenu />
      <button class="tool play" title={`Build nodes and play ${s.mapName} in the browser (${keyLabel('Mod+r')}) · Alt-click to start from the 3D camera (${keyLabel('Alt+Mod+r')})`}
        onClick={(e) => void playTest(e.altKey)}>
        ▶ PLAY <span class="mono">{s.mapName}</span>
      </button>
      <button class="tool primary" title="Build nodes and download the WAD" onClick={saveFile}>SAVE</button>
    </header>
  )
}

export function ShapeBar() {
  if (!ui.drawTool.value) return null
  const shape = ui.drawShape.value
  const num = (label: string, sig: { value: number }, min: number, max: number) => (
    <label class="mono">{label}
      <input type="number" min={min} max={max} value={sig.value} onKeyDown={(e) => e.stopPropagation()}
        onChange={(e) => (sig.value = Math.max(min, Math.min(max, Number((e.target as HTMLInputElement).value) || min)))} />
    </label>
  )
  return (
    <div class="shapebar">
      {DRAW_SHAPES.map((s) => <button key={s} class={shape === s ? 'on' : ''} onClick={() => (ui.drawShape.value = s)}>{s === 'lines' ? 'LINES' : s === 'rectangle' ? 'RECT' : s.toUpperCase()}</button>)}
      {shape === 'ellipse' && num('SIDES', ui.ellipseSides, 3, 64)}
      {shape === 'grid' && <>{num('COLS', ui.gridCols, 1, 32)}{num('ROWS', ui.gridRows, 1, 32)}</>}
      <span class="hint">{shape === 'lines' ? 'Click points · click the start to close · Return or right-click to finish open' : 'Drag corner to corner, or click both corners · ⇧ square · Tab next shape'}</span>
    </div>
  )
}

export function IssuesPanel() {
  const list = issues.value
  const [open, setOpen] = useState(true)
  const errors = list.filter((i) => i.severity === 'error').length
  const warnings = list.filter((i) => i.severity === 'warning').length
  return (
    <section class="issues">
      <header onClick={() => setOpen(!open)}>
        <span class="label">CHECKS</span>
        <span class={`count ${errors ? 'err' : warnings ? 'warn' : 'ok'}`}>{list.length ? `${errors} ERR · ${warnings} WARN` : 'OK'}</span>
        {checking.value && <span class="dim mono">checking…</span>}
        <span class="dim">{open ? '▾' : '▸'}</span>
      </header>
      {open && (
        <ul>
          {list.map((i, n) => (
            <li key={n} class={i.severity} onClick={() => {
              const r = run('sel.issue', { targets: i.targets })
              if (r?.result) ui.focusRequest.value = r.result
            }}>
              <span class="sev" />{i.message}
            </li>
          ))}
          {!list.length && !checking.value && <li class="info"><span class="sev" />No problems found.</li>}
        </ul>
      )}
    </section>
  )
}

export function StatusBar() {
  const s = state.value
  const m = map.value
  const c = ui.cursor.value
  const st = status.value
  const md = mode.value
  return (
    <footer class="statusbar mono">
      <span>{Math.round(c.x)}, {Math.round(c.y)}</span>
      <span>ZOOM {Math.round(ui.zoom.value * 100)}%</span>
      <span class="clickable" onClick={() => perform('view.gridUp')}>GRID {ui.gridSize.value}{ui.snap.value ? '' : ' · FREE'}</span>
      <span style={{ color: modeColors[md] }}>{selection.value.length ? `${selection.value.length} / ` : ''}{m ? { vertices: m.vertices.length, linedefs: m.linedefs.length, sectors: m.sectors.length, things: m.things.length }[md] : 0} {short[md]}</span>
      {selection.value.length > 0 && <span class="clickable" onClick={focusSelection}>ZOOM TO SEL</span>}
      <span class={`msg${st.error ? ' err' : ''}`}>{st.text}</span>
      <span class="dim">{s?.undoLabel ? `UNDO ${s.undoLabel.toUpperCase()}` : ''}</span>
      <button class="link dim" title="About BSP-1 Web: licence, source and credits" onClick={() => (ui.dialog.value = 'about')}>GPL-3.0</button>
      <span class="dim" title="BSP-1 core version this build was compiled from">CORE {bsp1Version.value}</span>
    </footer>
  )
}

export function ContextMenu() {
  const cm = contextMenu.value
  if (!cm) return null
  const close = () => (contextMenu.value = null)
  return (
    <div class="ctx-back" onPointerDown={close} onContextMenu={(e) => { e.preventDefault(); close() }}>
      <div class="menu-list ctx" style={{ left: Math.min(cm.x, innerWidth - 240), top: Math.min(cm.y, innerHeight - cm.items.length * 26 - 20) }} onPointerDown={(e) => e.stopPropagation()}>
        {cm.items.map((it, i) => ('separator' in it && it.separator) ? <hr key={i} /> : (
          <button key={i} onClick={() => { close(); (it as { run: () => void }).run() }}><span>{(it as { title: string }).title}</span></button>
        ))}
      </div>
    </div>
  )
}

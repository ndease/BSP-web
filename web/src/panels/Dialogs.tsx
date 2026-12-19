// Pickers and sheets: textures, flats, things, the door builder, find & replace, rename,
// prefabs and the shortcut list. Each follows the BSP-1 panel of the same name in
// Sources/BSP1/Panels.

import { useState, useMemo, useEffect, useRef } from 'preact/hooks'
import { run, catalog, state, core, flash } from '../core/core'
import type { DoorStyle, MapFragment } from '../core/types'
import { ui, mode, selection } from '../editor/store'
import { actions, keyLabel } from '../editor/actions'
import { Modal, Button, NumberField } from '../components/controls'
import { pictureURL } from '../canvas/pictures'
import { About } from './About'
import { beginPlacement, fragmentBounds, fragmentSummary, selectionAsPrefab, savePrefab, deletePrefab, exportPrefabs, importPrefabs } from '../editor/prefabs'
import { thingColors } from '../theme'

export function Dialogs() {
  const d = ui.dialog.value
  const close = () => { ui.dialog.value = null; ui.pickerTarget.value = null }
  switch (d) {
    case 'texture': return <PicturePicker kind="texture" onClose={close} />
    case 'flat': return <PicturePicker kind="flat" onClose={close} />
    case 'thing': return <ThingPicker onClose={close} />
    case 'door': return <DoorDialog onClose={close} />
    case 'find': return <FindDialog onClose={close} />
    case 'rename': return <RenameDialog onClose={close} />
    case 'shortcuts': return <Shortcuts onClose={close} />
    case 'prefabs': return <Prefabs onClose={close} />
    case 'savePrefab': return <SavePrefab onClose={close} />
    case 'about': return <About onClose={close} />
    default: return null
  }
}

function useSearch() {
  const [q, setQ] = useState('')
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => ref.current?.focus(), [])
  const input = <input ref={ref} class="search" placeholder="Search…" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.stopPropagation()} />
  return [q.trim().toUpperCase(), input] as const
}

function PicturePicker({ kind, onClose }: { kind: 'texture' | 'flat'; onClose: () => void }) {
  const cat = catalog.value
  const [q, input] = useSearch()
  const names = useMemo(() => (kind === 'texture' ? cat?.textures.map((t) => t.name) : cat?.flats) ?? [], [cat, kind])
  const sizes = useMemo(() => new Map(cat?.textures.map((t) => [t.name, t]) ?? []), [cat])
  const shown = names.filter((n) => !q || n.includes(q)).slice(0, 400)
  const choose = (n: string) => { ui.pickerTarget.value?.(n); onClose() }
  return (
    <Modal title={kind === 'texture' ? 'WALL TEXTURES' : 'FLATS'} onClose={onClose} wide>
      <div class="picker-bar">{input}<span class="mono dim">{names.length} {kind === 'texture' ? 'textures' : 'flats'}</span></div>
      {!names.length && <p class="hint">No {kind}s loaded. Open an IWAD, or set one with “Set IWAD…”, to get the game's textures.</p>}
      <div class="grid-picker">
        {shown.map((n) => {
          const url = pictureURL(kind, n)
          const s = sizes.get(n)
          return (
            <button key={n} class="cell" onClick={() => choose(n)} title={n}>
              <div class="img">{url && <img src={url} alt="" loading="lazy" />}</div>
              <span class="mono">{n}</span>
              {s && <span class="mono dim">{s.width}×{s.height}</span>}
            </button>
          )
        })}
      </div>
      {kind === 'texture' && <div class="row"><Button onClick={() => choose('-')}>NONE (–)</Button></div>}
    </Modal>
  )
}

function ThingPicker({ onClose }: { onClose: () => void }) {
  const cat = catalog.value
  const [q, input] = useSearch()
  const doom1 = state.value?.game === 'doom1'
  const things = (cat?.things ?? []).filter((t) => !(doom1 && t.doom2Only) && (!q || `${t.type} ${t.name}`.toUpperCase().includes(q)))
  const choose = (t: number) => {
    ui.lastThingType.value = t
    if (ui.pickerTarget.value) ui.pickerTarget.value(String(t))
    onClose()
  }
  return (
    <Modal title="THINGS" onClose={onClose} wide>
      <div class="picker-bar">{input}<span class="hint">Click to choose · drag onto the map to place</span></div>
      {(cat?.thingCategories ?? []).map((c) => {
        const list = things.filter((t) => t.category === c)
        if (!list.length) return null
        return (
          <div key={c}>
            <div class="label" style={{ color: thingColors[c] }}>{c.toUpperCase()}</div>
            <div class="grid-picker small">
              {list.map((t) => {
                const url = t.sprite ? pictureURL('sprite', t.sprite) : null
                return (
                  <button key={t.type} class={`cell${t.type === ui.lastThingType.value ? ' on' : ''}`} title={`${t.type} · ${t.name}`} draggable
                    onDragStart={(e) => { e.dataTransfer!.setData('application/x-bsp1-thing', String(t.type)); ui.lastThingType.value = t.type; setTimeout(onClose, 0) }}
                    onClick={() => choose(t.type)}>
                    <div class="img">{url && <img src={url} alt="" />}</div>
                    <span class="mono">{t.name}</span>
                  </button>
                )
              })}
            </div>
          </div>
        )
      })}
    </Modal>
  )
}

const FACES = ['BIGDOOR1', 'BIGDOOR2', 'BIGDOOR3', 'BIGDOOR4', 'BIGDOOR5', 'BIGDOOR6', 'BIGDOOR7', 'DOOR1', 'DOOR3', 'SPCDOOR1', 'SPCDOOR2', 'SPCDOOR3', 'SPCDOOR4', 'WOODGARG', 'BRNBIGC']
const TRACKS = ['DOORTRAK', 'DOORSTOP', 'DOORBLU', 'DOORYEL', 'DOORRED', 'METAL', 'SUPPORT2']

/** BSP-1: Panels/DoorBuilderSheet.swift */
function DoorDialog({ onClose }: { onClose: () => void }) {
  const cat = catalog.value
  const have = new Set(cat?.textures.map((t) => t.name) ?? [])
  const faces = [...FACES.filter((f) => have.has(f)), ...[...have].filter((n) => n.includes('DOOR') && !TRACKS.includes(n) && !FACES.includes(n))]
  const tracks = TRACKS.filter((t) => have.has(t) || !have.size)
  const [s, setS] = useState<DoorStyle>({ ...ui.doorStyle.value })
  const up = (p: Partial<DoorStyle>) => setS({ ...s, ...p })
  const insert = mode.value === 'linedefs'
  const build = () => { ui.doorStyle.value = s; run('door.build', s); onClose() }
  return (
    <Modal title={insert ? 'INSERT DOOR' : 'MAKE DOOR'} onClose={onClose} wide>
      <div class="label">FACE</div>
      <div class="grid-picker small">
        {(faces.length ? faces : [s.face]).map((f) => {
          const url = pictureURL('texture', f)
          return <button key={f} class={`cell${s.face === f ? ' on' : ''}`} onClick={() => up({ face: f })}><div class="img">{url && <img src={url} alt="" />}</div><span class="mono">{f}</span></button>
        })}
      </div>
      <div class="form">
        <label>TRACK<select value={s.track} onChange={(e) => up({ track: (e.target as HTMLSelectElement).value })}>{tracks.map((t) => <option key={t}>{t}</option>)}</select></label>
        <label>LOCK
          <div class="row">{(['none', 'blue', 'yellow', 'red'] as const).map((k) => <Button key={k} active={s.key === k} onClick={() => up({ key: k })}>{k.toUpperCase()}</Button>)}</div>
        </label>
        <label>OPENS
          <div class="row"><Button active={!s.remote} onClick={() => up({ remote: false })}>THE DOOR</Button><Button active={s.remote} onClick={() => up({ remote: true })}>A SWITCH</Button></div>
        </label>
        {s.remote && <label>SWITCH<div class="row"><Button active={!s.switchRepeats} onClick={() => up({ switchRepeats: false })}>ONCE</Button><Button active={s.switchRepeats} onClick={() => up({ switchRepeats: true })}>REPEATABLE</Button></div></label>}
        {!(s.remote && s.key !== 'none') && (
          <>
            <label>BEHAVIOR<div class="row"><Button active={s.behavior === 'openWaitClose'} onClick={() => up({ behavior: 'openWaitClose' })}>AUTO-CLOSE</Button><Button active={s.behavior === 'stayOpen'} onClick={() => up({ behavior: 'stayOpen' })}>STAY OPEN</Button></div></label>
            <label>SPEED<div class="row"><Button active={!s.fast} onClick={() => up({ fast: false })}>NORMAL</Button><Button active={s.fast} onClick={() => up({ fast: true })}>FAST</Button></div></label>
          </>
        )}
        {s.remote && s.key !== 'none' && <p class="hint">Locked switch doors always open fast and stay open — the only kind vanilla Doom has.</p>}
        {insert && <NumberField label="DEPTH" value={s.depth} step={8} min={8} onChange={(v) => up({ depth: typeof v === 'number' ? v : typeof v === 'object' && 'add' in v ? Math.max(8, s.depth + v.add) : s.depth })} />}
      </div>
      <div class="row end"><Button onClick={onClose}>CANCEL</Button><Button primary onClick={build}>{insert ? 'INSERT DOOR' : 'MAKE DOOR'}</Button></div>
    </Modal>
  )
}

/** BSP-1: Panels/FindReplaceSheet.swift */
function FindDialog({ onClose }: { onClose: () => void }) {
  const cat = catalog.value
  const [kind, setKind] = useState(cat?.searchKinds[0] ?? 'Wall Texture')
  const [value, setValue] = useState('')
  const [replacement, setReplacement] = useState('')
  const [within, setWithin] = useState(false)
  const [found, setFound] = useState<number | null>(null)
  const q = { kind, value, withinSelection: within, replacement }
  return (
    <Modal title="FIND & REPLACE" onClose={onClose}>
      <div class="form">
        <label>FIND<select value={kind} onChange={(e) => setKind((e.target as HTMLSelectElement).value)}>{cat?.searchKinds.map((k) => <option key={k}>{k}</option>)}</select></label>
        <label>VALUE<input value={value} placeholder={kind.includes('Texture') || kind === 'Flat' ? 'Name, * and ? wildcards' : 'Number'} onInput={(e) => setValue((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.stopPropagation()} /></label>
        <label>REPLACE<input value={replacement} onInput={(e) => setReplacement((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.stopPropagation()} /></label>
        <label class="check"><input type="checkbox" checked={within} onChange={(e) => setWithin((e.target as HTMLInputElement).checked)} /> Only in the selection ({selection.value.length})</label>
      </div>
      {found !== null && <p class="mono">{found} found</p>}
      <div class="row end">
        <Button onClick={() => { const r = run('search.find', q); if (r) setFound(r.result.length) }}>FIND ALL</Button>
        <Button primary disabled={!replacement} onClick={() => { run('search.replace', q); onClose() }}>REPLACE ALL</Button>
      </div>
    </Modal>
  )
}

function RenameDialog({ onClose }: { onClose: () => void }) {
  const s = state.value!
  const [to, setTo] = useState(s.freeMapNames[0] ?? '')
  return (
    <Modal title={`RENAME ${s.mapName}`} onClose={onClose}>
      {s.freeMapNames.length ? (
        <>
          <p class="hint">{s.game === 'doom1' ? 'Doom 1 games play E1M1–E4M9.' : s.game === 'doom2' ? 'Doom 2 games play MAP01–MAP32.' : 'Doom 1 games play E1M1–E4M9; Doom 2 games play MAP01–MAP32.'}</p>
          <select value={to} onChange={(e) => setTo((e.target as HTMLSelectElement).value)}>{s.freeMapNames.map((n) => <option key={n}>{n}</option>)}</select>
          <div class="row end"><Button onClick={onClose}>CANCEL</Button><Button primary onClick={() => { const r = run('map.rename', { from: s.mapName, to }); if (r?.result) flash(r.result, true); onClose() }}>RENAME</Button></div>
        </>
      ) : <p class="hint">Every map name this game plays is already used in this WAD.</p>}
    </Modal>
  )
}

function Shortcuts({ onClose }: { onClose: () => void }) {
  const groups = [...new Set(actions.map((a) => a.group))]
  return (
    <Modal title="KEYBOARD SHORTCUTS" onClose={onClose} wide>
      <div class="shortcuts">
        {groups.map((g) => (
          <div key={g}>
            <div class="label">{g.toUpperCase()}</div>
            {actions.filter((a) => a.group === g && a.keys?.length).map((a) => (
              <div class="shortcut" key={a.id}><span>{a.title}</span><span class="keys">{a.keys!.map(keyLabel).join('  ')}</span></div>
            ))}
          </div>
        ))}
        <div>
          <div class="label">MAP</div>
          {[['Pan', 'Space-drag / middle-drag / two-finger scroll'], ['Zoom', 'Wheel / pinch / + −'], ['Add to selection', '⇧-click'], ['Place freely', '⌥ while drawing or dragging'], ['Finish open path', 'Return / right-click'], ['Cancel', 'Esc']].map(([a, k]) => (
            <div class="shortcut" key={a}><span>{a}</span><span class="keys">{k}</span></div>
          ))}
        </div>
      </div>
    </Modal>
  )
}

/** BSP-1: PrefabBrowser. Click a card to pick it up, then click in the map to drop it. */
function Prefabs({ onClose }: { onClose: () => void }) {
  const [builtIn] = useState<MapFragment[]>(() => { try { return core().call('prefab.list', {}).result } catch { return [] } })
  const mine = ui.myPrefabs.value
  const fileRef = useRef<HTMLInputElement>(null)
  const pick = (f: MapFragment) => { beginPlacement(f); onClose() }
  const card = (f: MapFragment, own: boolean) => (
    <div key={(own ? 'mine:' : 'builtin:') + f.name} class="prefab-card">
      <button class="cell" title={`Pick up ${f.name}, then click in the map to place it`} onClick={() => pick(f)}>
        <FragmentThumb f={f} />
        <span class="mono">{f.name}</span>
        <span class="mono faint">{fragmentSummary(f)}</span>
      </button>
      {own && <button class="prefab-delete" title={`Delete ${f.name}`} onClick={() => deletePrefab(f.name)}>×</button>}
    </div>
  )
  return (
    <Modal title="PREFABS" onClose={onClose} wide>
      <div class="row prefab-bar">
        <Button primary disabled={!selection.value.length} onClick={() => { if (selectionAsPrefab()) ui.dialog.value = 'savePrefab' }}>+ SAVE SELECTION</Button>
        <span class="spacer" />
        <Button onClick={() => fileRef.current?.click()}>IMPORT…</Button>
        <Button disabled={!mine.length} onClick={exportPrefabs}>EXPORT</Button>
        <input ref={fileRef} type="file" accept=".json,application/json" hidden
          onChange={(e) => { const i = e.target as HTMLInputElement; const f = i.files?.[0]; if (f) void importPrefabs(f); i.value = '' }} />
      </div>
      <p class="hint">Click a prefab, then click in the map to place it · R rotate · M mirror · ⌥-click places more · Esc cancels. Walls use your current default textures; dashed edges join whatever room you drop them into.</p>
      <div class="label">MINE · {mine.length}</div>
      {mine.length
        ? <div class="grid-picker small">{mine.map((f) => card(f, true))}</div>
        : <p class="hint">Select sectors and press SAVE SELECTION to build your own kit. Saved prefabs stay in this browser; EXPORT backs them up.</p>}
      <div class="label">BUILT-IN · {builtIn.length}</div>
      <div class="grid-picker small">{builtIn.map((f) => card(f, false))}</div>
    </Modal>
  )
}

/** BSP-1: saveSelectionAsPrefab's name prompt. */
function SavePrefab({ onClose }: { onClose: () => void }) {
  const [f] = useState(() => selectionAsPrefab())
  const [name, setName] = useState(() => (mode.value === 'sectors' && selection.value.length === 1 ? 'Room' : ''))
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => { ref.current?.focus(); ref.current?.select() }, [])
  if (!f) { onClose(); return null }
  const save = () => { savePrefab(f, name); onClose() }
  return (
    <Modal title="SAVE AS PREFAB" onClose={onClose}>
      <div class="save-prefab">
        <FragmentThumb f={f} />
        <p class="hint">{fragmentSummary(f)}. Open edges will join whatever room you drop it into.</p>
      </div>
      <input ref={ref} class="search" placeholder="Prefab name" value={name}
        onInput={(e) => setName((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => { e.stopPropagation(); if (e.key === 'Enter') save(); if (e.key === 'Escape') onClose() }} />
      <div class="row end"><Button onClick={onClose}>CANCEL</Button><Button primary onClick={save}>SAVE</Button></div>
    </Modal>
  )
}

/** BSP-1: FragmentPreview. Solid walls bright, open edges dashed, two-sided lines dim, things as dots. */
function FragmentThumb({ f }: { f: MapFragment }) {
  const b = fragmentBounds(f)
  const s = 56 / Math.max(b.maxX - b.minX, b.maxY - b.minY, 1)
  const ox = (56 - (b.maxX - b.minX) * s) / 2, oy = (56 - (b.maxY - b.minY) * s) / 2
  const X = (x: number) => ox + (x - b.minX) * s, Y = (y: number) => oy + (b.maxY - y) * s
  return (
    <svg class="img" viewBox="-4 -4 64 64">
      {f.linedefs.map((l, i) => {
        const a = f.vertices[l.v1], c = f.vertices[l.v2]
        const sides = [l.front, l.back].filter((x): x is number => x !== undefined && x !== null)
        const solid = sides.length < 2
        const open = !solid && sides.some((x) => f.sidedefs?.[x]?.sector === -1)
        return <line key={i} x1={X(a.x)} y1={Y(a.y)} x2={X(c.x)} y2={Y(c.y)} stroke="currentColor"
          stroke-width={solid ? 1.6 : 1} opacity={solid ? 1 : open ? 0.5 : 0.65} stroke-dasharray={open ? '3 2' : undefined} />
      })}
      {f.things.map((t, i) => <circle key={`t${i}`} cx={X(t.x)} cy={Y(t.y)} r="2" fill="var(--thing, #E8A33D)" />)}
    </svg>
  )
}

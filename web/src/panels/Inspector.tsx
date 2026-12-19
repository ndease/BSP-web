// The inspector (BSP-1: Panels/InspectorView.swift). Edits apply to the whole selection through
// the core's `edit.props` command, one undo step each.

import { useState } from 'preact/hooks'
import { run, map, catalog, state } from '../core/core'
import type { MapData, ObjectKind, PatchValue } from '../core/types'
import { ui, selection, mode } from '../editor/store'
import { perform } from '../editor/actions'
import { ThingPalette } from './ThingPalette'
import { Section, NumberField, Swatch, Flags, Fader, AngleDial, Button, common } from '../components/controls'

const set = (kind: ObjectKind, indices: number[], field: string, v: PatchValue) => {
  if (indices.length) run('edit.props', { kind, indices, patch: { [field]: v } })
}

function pick(kind: 'texture' | 'flat' | 'thing', apply: (name: string) => void) {
  ui.pickerTarget.value = apply
  ui.dialog.value = kind
}

export function Inspector() {
  const m = map.value
  const sel = selection.value
  if (!m) return null
  const md = mode.value
  return (
    <div class="inspector">
      {/* BSP-1: InspectorView: in Things mode the palette replaces the map overview. */}
      {md === 'things' ? <>{sel.length > 0 && <Things m={m} sel={sel} />}<ThingPalette /></>
        : !sel.length ? <MapSummary m={m} /> : md === 'vertices' ? <Vertices m={m} sel={sel} />
        : md === 'linedefs' ? <Lines m={m} sel={sel} /> : <Sectors m={m} sel={sel} />}
    </div>
  )
}

function MapSummary({ m }: { m: MapData }) {
  const s = state.value!
  const d = s.defaults
  const setDef = (patch: Partial<typeof d>) => run('edit.defaults', { ...d, ...patch })
  return (
    <>
      <Section title={`MAP ${m.name}`}>
        <div class="stats mono">
          <span>{m.vertices.length}<em>VERT</em></span><span>{m.linedefs.length}<em>LINE</em></span>
          <span>{m.sectors.length}<em>SECT</em></span><span>{m.things.length}<em>THNG</em></span>
        </div>
        <p class="hint">Click to select · drag to move · D to draw · ` for 3D · ? for shortcuts</p>
      </Section>
      <Section title="NEW GEOMETRY">
        <div class="swatches">
          <Swatch label="WALL" kind="texture" name={d.wall} onPick={() => pick('texture', (n) => setDef({ wall: n, upper: n, lower: n }))} />
          <Swatch label="FLOOR" kind="flat" name={d.floor} onPick={() => pick('flat', (n) => setDef({ floor: n }))} />
          <Swatch label="CEILING" kind="flat" name={d.ceiling} onPick={() => pick('flat', (n) => setDef({ ceiling: n }))} />
        </div>
        <NumberField label="FLOOR" value={d.floorHeight} onChange={(v) => setDef({ floorHeight: applyLocal(v, d.floorHeight) })} />
        <NumberField label="CEIL" value={d.ceilingHeight} onChange={(v) => setDef({ ceilingHeight: applyLocal(v, d.ceilingHeight) })} />
        <Fader label="LIGHT" value={d.light} onChange={(v) => setDef({ light: v })} />
      </Section>
    </>
  )
}

function applyLocal(v: PatchValue, old: number): number {
  if (typeof v === 'number') return v
  if (typeof v === 'object' && 'add' in v) return old + v.add
  return old
}

function Vertices({ m, sel }: { m: MapData; sel: number[] }) {
  const vs = sel.map((i) => m.vertices[i]).filter(Boolean)
  return (
    <Section title={sel.length === 1 ? `VERTEX ${sel[0]}` : `${sel.length} VERTICES`}>
      <NumberField label="X" value={common(vs.map((v) => v.x))} onChange={(v) => set('vertex', sel, 'x', v)} />
      <NumberField label="Y" value={common(vs.map((v) => v.y))} onChange={(v) => set('vertex', sel, 'y', v)} />
    </Section>
  )
}

function SpecialSelect(props: { value: number | null; onChange: (id: number) => void }) {
  const cat = catalog.value
  const [q, setQ] = useState('')
  if (!cat) return null
  const shown = cat.specials.filter((s) => !q || `${s.id} ${s.trigger} ${s.name}`.toLowerCase().includes(q.toLowerCase()))
  const groups = [...new Set(shown.map((s) => s.category))]
  return (
    <div class="field col">
      <span class="label">SPECIAL</span>
      <input class="search" placeholder="Search specials…" value={q} onInput={(e) => setQ((e.target as HTMLInputElement).value)} onKeyDown={(e) => e.stopPropagation()} />
      <select value={props.value ?? ''} onChange={(e) => props.onChange(Number((e.target as HTMLSelectElement).value))}>
        {props.value === null && <option value="">— mixed —</option>}
        {groups.map((g) => (
          <optgroup key={g} label={g}>
            {shown.filter((s) => s.category === g).map((s) => <option key={s.id} value={s.id}>{`${s.id} · ${s.trigger} ${s.name}`}</option>)}
          </optgroup>
        ))}
      </select>
    </div>
  )
}

function SideEditor({ m, sides, title }: { m: MapData; sides: number[]; title: string }) {
  if (!sides.length) return null
  const sd = sides.map((i) => m.sidedefs[i])
  const tex = (part: 'upper' | 'middle' | 'lower', label: string) => (
    <Swatch label={label} kind="texture" name={common(sd.map((s) => s[part]))}
      onPick={() => pick('texture', (n) => set('sidedef', sides, part, n))}
      onClear={() => set('sidedef', sides, part, '-')} />
  )
  return (
    <Section title={title}>
      <div class="swatches">{tex('upper', 'UPPER')}{tex('middle', 'MIDDLE')}{tex('lower', 'LOWER')}</div>
      <NumberField label="X OFF" value={common(sd.map((s) => s.xOffset))} step={8} onChange={(v) => set('sidedef', sides, 'xOffset', v)} />
      <NumberField label="Y OFF" value={common(sd.map((s) => s.yOffset))} step={8} onChange={(v) => set('sidedef', sides, 'yOffset', v)} />
      <NumberField label="SECTOR" value={common(sd.map((s) => s.sector))} step={1} min={0} onChange={(v) => set('sidedef', sides, 'sector', v)} />
    </Section>
  )
}

function Lines({ m, sel }: { m: MapData; sel: number[] }) {
  const ls = sel.map((i) => m.linedefs[i]).filter(Boolean)
  const cat = catalog.value
  const fronts = ls.flatMap((l) => (l.front !== undefined ? [l.front] : []))
  const backs = ls.flatMap((l) => (l.back !== undefined ? [l.back] : []))
  const c = ui.curve.value
  const setCurve = (p: Partial<typeof c>) => (ui.curve.value = { ...c, ...p })
  return (
    <>
      <Section title={sel.length === 1 ? `LINEDEF ${sel[0]}` : `${sel.length} LINEDEFS`}
        right={sel.length === 1 && <span class="mono dim">{Math.round(Math.hypot(m.vertices[ls[0].v2].x - m.vertices[ls[0].v1].x, m.vertices[ls[0].v2].y - m.vertices[ls[0].v1].y))} u</span>}>
        {cat && <Flags flags={cat.lineFlags} values={ls.map((l) => l.flags)} onToggle={(bit, on) => set('linedef', sel, 'flags', on ? { set: bit } : { clear: bit })} />}
        <SpecialSelect value={common(ls.map((l) => l.special))} onChange={(id) => set('linedef', sel, 'special', id)} />
        <NumberField label="TAG" value={common(ls.map((l) => l.tag))} step={1} min={0} onChange={(v) => set('linedef', sel, 'tag', v)} />
        <div class="row">
          <Button onClick={() => perform('lines.flip')}>FLIP</Button>
          <Button onClick={() => perform('lines.split')}>SPLIT</Button>
          <Button onClick={() => (ui.dialog.value = 'door')} disabled={!backs.length}>DOOR…</Button>
        </div>
      </Section>
      <SideEditor m={m} sides={fronts} title="FRONT SIDE" />
      <SideEditor m={m} sides={backs} title="BACK SIDE" />
      <Section title="CURVE">
        <NumberField label="ANGLE" value={c.degrees} step={15} min={1} max={359} onChange={(v) => setCurve({ degrees: Math.max(1, Math.min(359, applyLocal(v, c.degrees))) })} />
        <NumberField label="PIECES" value={c.segments} step={1} min={2} max={64} onChange={(v) => setCurve({ segments: Math.max(2, Math.min(64, applyLocal(v, c.segments))) })} />
        <div class="row">
          <Button active={c.outward} onClick={() => setCurve({ outward: true })}>OUT</Button>
          <Button active={!c.outward} onClick={() => setCurve({ outward: false })}>IN</Button>
          <Button primary onClick={() => perform('lines.curve')} onHover={(on) => (ui.curvePreview.value = on)}>CURVE</Button>
        </div>
      </Section>
    </>
  )
}

function Sectors({ m, sel }: { m: MapData; sel: number[] }) {
  const ss = sel.map((i) => m.sectors[i]).filter(Boolean)
  const cat = catalog.value
  const [prop, setProp] = useState('Floor')
  const [stepBy, setStepBy] = useState(8)
  return (
    <>
      <Section title={sel.length === 1 ? `SECTOR ${sel[0]}` : `${sel.length} SECTORS`}>
        <div class="swatches">
          <Swatch label="FLOOR" kind="flat" name={common(ss.map((s) => s.floorTexture))} onPick={() => pick('flat', (n) => set('sector', sel, 'floorTexture', n))} />
          <Swatch label="CEILING" kind="flat" name={common(ss.map((s) => s.ceilingTexture))} onPick={() => pick('flat', (n) => set('sector', sel, 'ceilingTexture', n))} />
        </div>
        <NumberField label="FLOOR" value={common(ss.map((s) => s.floorHeight))} onChange={(v) => set('sector', sel, 'floorHeight', v)} />
        <NumberField label="CEIL" value={common(ss.map((s) => s.ceilingHeight))} onChange={(v) => set('sector', sel, 'ceilingHeight', v)} />
        <Fader label="LIGHT" value={common(ss.map((s) => s.light))} onChange={(v) => set('sector', sel, 'light', v)} />
        {cat && (
          <div class="field col">
            <span class="label">TYPE</span>
            <select value={common(ss.map((s) => s.special)) ?? ''} onChange={(e) => set('sector', sel, 'special', Number((e.target as HTMLSelectElement).value))}>
              {common(ss.map((s) => s.special)) === null && <option value="">— mixed —</option>}
              {cat.sectorTypes.map((t) => <option key={t.id} value={t.id}>{`${t.id} · ${t.name}`}</option>)}
            </select>
          </div>
        )}
        <NumberField label="TAG" value={common(ss.map((s) => s.tag))} step={1} min={0} onChange={(v) => set('sector', sel, 'tag', v)} />
        <div class="row">
          <Button onClick={() => perform('sectors.join')} disabled={sel.length < 2}>JOIN</Button>
          <Button onClick={() => perform('sectors.merge')} disabled={sel.length < 2}>MERGE</Button>
          <Button onClick={() => (ui.dialog.value = 'door')}>DOOR…</Button>
        </div>
      </Section>
      {sel.length >= 2 && cat && (
        <Section title="GRADIENT">
          <div class="row">
            {cat.sectorProperties.map((p) => <Button key={p} active={prop === p} onClick={() => setProp(p)}>{p.toUpperCase()}</Button>)}
          </div>
          <div class="row">
            <Button onClick={() => run('sector.gradient', { property: prop })} disabled={sel.length < 3} title="Even steps from the first sector picked to the last">SPREAD</Button>
            <NumberField label="BY" value={stepBy} step={8} onChange={(v) => setStepBy(applyLocal(v, stepBy))} />
            <Button onClick={() => run('sector.step', { property: prop, by: stepBy })} title="Each sector the first's value plus this per step">STEP</Button>
          </div>
          <p class="hint">⇧-click sectors in the order you want.</p>
        </Section>
      )}
    </>
  )
}

function Things({ m, sel }: { m: MapData; sel: number[] }) {
  const ts = sel.map((i) => m.things[i]).filter(Boolean)
  const cat = catalog.value
  const type = common(ts.map((t) => t.type))
  const def = cat?.things.find((d) => d.type === type)
  return (
    <Section title={sel.length === 1 ? `THING ${sel[0]}` : `${sel.length} THINGS`}>
      <div class="swatches">
        <Swatch label="TYPE" kind="sprite" name={def?.sprite ?? (type === null ? null : String(type))}
          onPick={() => pick('thing', (n) => { ui.lastThingType.value = Number(n); set('thing', sel, 'type', Number(n)) })} />
      </div>
      <p class="mono thing-name">{type === null ? '— mixed —' : def ? `${def.type} · ${def.name}` : `Unknown (${type})`}</p>
      <AngleDial value={common(ts.map((t) => t.angle))} onChange={(a) => set('thing', sel, 'angle', a)} />
      {cat && <Flags flags={cat.thingFlags} values={ts.map((t) => t.flags)} onToggle={(bit, on) => set('thing', sel, 'flags', on ? { set: bit } : { clear: bit })} />}
      <NumberField label="X" value={common(ts.map((t) => t.x))} onChange={(v) => set('thing', sel, 'x', v)} />
      <NumberField label="Y" value={common(ts.map((t) => t.y))} onChange={(v) => set('thing', sel, 'y', v)} />
    </Section>
  )
}

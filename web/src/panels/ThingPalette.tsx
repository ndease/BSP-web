// "Place Things": the sprite palette in the Things inspector. Drag a tile onto the map, or click
// it to pick the thing up and click it down (Alt-click places several, Esc drops it).
// BSP-1: Panels/ThingPalette.swift

import { useState } from 'preact/hooks'
import { state, catalog } from '../core/core'
import type { ThingDef } from '../core/types'
import { ui } from '../editor/store'
import { pickUpThing } from '../editor/actions'
import { pictureURL } from '../canvas/pictures'
import { thingColors } from '../theme'
import { Section } from '../components/controls'

/** The drag payload the map canvas accepts (MapCanvasController.drop). */
export const THING_DRAG_TYPE = 'application/x-bsp1-thing'

export function ThingPalette() {
  const s = state.value
  const cat = catalog.value
  const [query, setQuery] = useState('')
  const [open, setOpen] = useState(() => localStorage.getItem('bsp1.fold.thingPalette') !== '0')
  if (!s || !cat) return null
  void s.resourceRev   // sprites change with the IWAD

  const toggle = () => { setOpen(!open); try { localStorage.setItem('bsp1.fold.thingPalette', open ? '0' : '1') } catch { /* private mode */ } }
  const doom1 = s.game === 'doom1'
  const available = cat.things.filter((t) => !(doom1 && t.doom2Only))
  const byType = new Map(available.map((t) => [t.type, t]))
  const q = query.trim().toLowerCase()
  const category = ui.thingCategory.value
  // A search looks through every category.
  const defs = q
    ? available.filter((t) => t.name.toLowerCase().includes(q) || String(t.type) === q)
    : available.filter((t) => !category || t.category === category)
  const recent = ui.recentThings.value.map((t) => byType.get(t)).filter((t): t is ThingDef => !!t).slice(0, 6)
  const held = ui.heldThing.value

  return (
    <Section title="PLACE THINGS" right={
      <button class="fold" onClick={toggle} title={open ? 'Hide' : 'Show'}>{open ? 'Drag onto map ▾' : '▸'}</button>
    }>
      {open && (
        <div class="thing-palette">
          <div class="palette-bar">
            <input class="search" placeholder="SEARCH" value={query}
              onInput={(e) => setQuery((e.target as HTMLInputElement).value)}
              onKeyDown={(e) => {
                e.stopPropagation()
                if (e.key === 'Enter' && defs[0]) pickUpThing(defs[0].type)
                if (e.key === 'Escape') setQuery('')
              }} />
            <select class="mono" value={category} disabled={!!q} title="Category"
              style={{ '--dot': thingColors[category] ?? 'var(--text)' }}
              onChange={(e) => (ui.thingCategory.value = (e.target as HTMLSelectElement).value)}>
              <option value="">ALL</option>
              {cat.thingCategories.map((c) => <option key={c} value={c}>{c.toUpperCase()}</option>)}
            </select>
          </div>

          {recent.length > 0 && !q && (
            <>
              <div class="label faint">RECENT</div>
              <div class="palette-recent">
                {recent.map((d) => <Tile key={d.type} def={d} compact active={d.type === held} />)}
              </div>
            </>
          )}

          {defs.length
            ? <div class="palette-grid">{defs.map((d) => <Tile key={d.type} def={d} active={d.type === held || (held === null && d.type === ui.lastThingType.value)} />)}</div>
            : <p class="hint">No things match “{query}”.</p>}

          <p class="hint">
            {held !== null
              ? <>Click in the map to place {byType.get(held)?.name ?? 'it'} · Alt-click places several · Esc to cancel</>
              : <>Click a tile to pick it up, then click in the map. Alt-click places several. Or drag a tile onto the map.</>}
          </p>
        </div>
      )}
    </Section>
  )
}

function Tile({ def, compact, active }: { def: ThingDef; compact?: boolean; active: boolean }) {
  const url = def.sprite ? pictureURL('sprite', def.sprite) : null
  return (
    <button class={`thing-tile${compact ? ' compact' : ''}${active ? ' on' : ''}`} draggable
      title={`${def.name} · #${def.type} — drag onto the map, or click to pick up`}
      onClick={() => (ui.heldThing.value === def.type ? (ui.heldThing.value = null) : pickUpThing(def.type))}
      onDragStart={(e) => {
        e.dataTransfer!.setData(THING_DRAG_TYPE, String(def.type))
        e.dataTransfer!.effectAllowed = 'copy'
        const img = (e.currentTarget as HTMLElement).querySelector('img')
        if (img) e.dataTransfer!.setDragImage(img, img.width / 2, img.height / 2)
        ui.lastThingType.value = def.type   // the canvas draws it as the ghost while dragging
      }}>
      <div class="img">
        {url ? <img src={url} alt="" draggable={false} /> : <i class="ring" style={{ borderColor: thingColors[def.category] }} />}
      </div>
      {!compact && <span class="mono">{def.name}</span>}
    </button>
  )
}

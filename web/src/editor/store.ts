// UI-only state: things the Swift session doesn't need to know (view, tools, panels).
// Map, selection, mode and undo live in the core (see core/core.ts).

import { signal, computed } from '@preact/signals'
import { state, map } from '../core/core'
import type { DoorStyle, Issue, MapFragment, Point, Rect, SurfaceRef } from '../core/types'

export type DrawShape = 'lines' | 'rectangle' | 'ellipse' | 'grid'
export const DRAW_SHAPES: DrawShape[] = ['lines', 'rectangle', 'ellipse', 'grid']

const stored = <T,>(key: string, fallback: T) => {
  const s = signal<T>((() => {
    try { const v = localStorage.getItem('bsp1.' + key); return v === null ? fallback : JSON.parse(v) } catch { return fallback }
  })())
  s.subscribe((v) => { try { localStorage.setItem('bsp1.' + key, JSON.stringify(v)) } catch { /* private mode */ } })
  return s
}

export const ui = {
  gridSize: stored('gridSize', 32),
  snap: signal(true),
  showTextures: stored('showTextures', true),
  show3D: signal(false),
  drawTool: signal(false),
  drawShape: signal<DrawShape>('lines'),
  ellipseSides: stored('ellipseSides', 16),
  gridCols: stored('gridCols', 4),
  gridRows: stored('gridRows', 4),
  curve: stored('curve', { degrees: 90, segments: 8, outward: true }),
  curvePreview: signal(false),
  lastThingType: stored('lastThingType', 3001),
  /** Thing types placed most recently, newest first (the palette's Recent row). */
  recentThings: stored<number[]>('recentThings', []),
  /** The palette's category ('' for all). */
  thingCategory: stored('thingCategory', 'Monsters'),
  /** A thing picked up from the palette: it follows the pointer until clicked down. */
  heldThing: signal<number | null>(null),
  doorStyle: stored<DoorStyle>('doorStyle', {
    face: 'BIGDOOR2', track: 'DOORTRAK', key: 'none', behavior: 'openWaitClose',
    fast: false, depth: 16, remote: false, switchRepeats: false,
  }),
  collisions3D: stored('collisions3D', false),

  /** Pointer position in map units, and what is under it. */
  cursor: signal<Point>({ x: 0, y: 0 }),
  hover: signal<number | null>(null),
  zoom: signal(1),

  /** Requests to the canvas: frame the whole map, or a rect. */
  frameRequest: signal(0),
  focusRequest: signal<Rect | null>(null),

  /** Where the 3D view opens, and its facing in degrees (Doom convention). */
  camera3D: signal<{ x: number; y: number; yaw: number } | null>(null),
  /** Surfaces selected in the 3D view. */
  surfaces3D: signal<SurfaceRef[]>([]),
  /** The 3D paint brush: the last texture picked or sampled. */
  lastTexture: signal<{ name: string; flat: boolean } | null>(null),

  dialog: signal<null | 'door' | 'find' | 'texture' | 'flat' | 'thing' | 'rename' | 'shortcuts' | 'prefabs' | 'savePrefab' | 'about'>(null),
  /** What a texture/flat/thing picker writes to when a name is picked. */
  pickerTarget: signal<null | ((name: string) => void)>(null),
  clipboard: stored<MapFragment | null>('clipboard', null),
  /** A pasted piece or prefab following the pointer until clicked down (BSP-1: doc.placement). */
  placement: signal<MapFragment | null>(null),
  /** The user's own prefabs (BSP-1 keeps them as JSON files in Application Support). */
  myPrefabs: stored<MapFragment[]>('prefabs', []),
  issueSelected: signal<Issue | null>(null),
}

export const selection = computed(() => state.value?.selection ?? [])
export const selectionSet = computed(() => new Set(selection.value))
export const mode = computed(() => state.value?.mode ?? 'linedefs')

/** The 3D camera marker: placed, or player 1's start, or the middle of the map. */
export const cameraMark = computed(() => {
  if (ui.camera3D.value) return ui.camera3D.value
  const m = map.value
  const p1 = m?.things.find((t) => t.type === 1)
  if (p1) return { x: p1.x, y: p1.y, yaw: p1.angle }
  return { x: 0, y: 0, yaw: 90 }
})

export function snapped(p: Point): Point {
  if (!ui.snap.value) return { x: Math.round(p.x), y: Math.round(p.y) }
  const g = ui.gridSize.value
  return { x: Math.round(p.x / g) * g, y: Math.round(p.y / g) * g }
}

export const GRID_SIZES = [1, 2, 4, 8, 16, 32, 64, 128, 256, 512, 1024]

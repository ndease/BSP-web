// Placing pasted pieces and prefabs, and the user's own prefab library.
// BSP-1: Editor/Clipboard.swift (beginPlacement, placementOffset, commitPlacement,
// saveSelectionAsPrefab) and PrefabLibrary.

import { run, flash } from '../core/core'
import type { MapFragment } from '../core/types'
import { ui } from './store'

type Point = { x: number; y: number }

export function fragmentBounds(f: MapFragment) {
  const pts: Point[] = [...f.vertices, ...f.things]
  if (!pts.length) return { minX: 0, minY: 0, maxX: 0, maxY: 0 }
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y)
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) }
}

/** BSP-1: MapFragment.summary, e.g. "1 sector · 4 lines". */
export function fragmentSummary(f: MapFragment): string {
  const part = (n: number, w: string) => (n ? [`${n} ${w}${n === 1 ? '' : 's'}`] : [])
  return [...part(f.sectors?.length ?? 0, 'sector'), ...part(f.linedefs.length, 'line'), ...part(f.things.length, 'thing')].join(' · ')
}

const label = (f: MapFragment) => (f.name === 'Selection' ? fragmentSummary(f) : f.name)
const grid = () => (ui.snap.value ? ui.gridSize.value : undefined)

/** The fragment's centre under the pointer, kept on the grid. Must match the core's
 *  Session.placementOffset, which places it when clicked. */
export function placementOffset(f: MapFragment, cursor: Point): Point {
  const b = fragmentBounds(f), g = grid() ?? 1
  const r = (v: number) => Math.round(v / g) * g
  return { x: r(cursor.x) - r((b.minX + b.maxX) / 2), y: r(cursor.y) - r((b.minY + b.maxY) / 2) }
}

/** Picks the piece up: it follows the pointer until a click in the map drops it. */
export function beginPlacement(f: MapFragment) {
  ui.show3D.value = false
  ui.drawTool.value = false
  ui.heldThing.value = null
  ui.placement.value = f
  flash(`Click to place ${label(f)} · R rotate · M mirror · ⌥-click places more · Esc cancel`)
}

export function cancelPlacement() {
  ui.placement.value = null
  flash('')
}

function transform(op: 'rotate' | 'mirror') {
  const f = ui.placement.value
  if (!f) return
  const out = run('prefab.transform', { fragment: f, op })?.result
  if (out) ui.placement.value = out
}
export const rotatePlacement = () => transform('rotate')
export const mirrorPlacement = () => transform('mirror')

/** Drops the piece at the pointer; with keepGoing (Alt-click) it stays picked up. */
export function commitPlacement(at: Point, keepGoing: boolean) {
  const f = ui.placement.value
  if (!f) return
  run('clip.paste', { fragment: f, x: at.x, y: at.y, grid: grid() })
  if (!keepGoing) ui.placement.value = null
}

// MARK: The user's prefabs

/** The selection as a prefab, centred on the origin, or null (with a message) if nothing is selected. */
export function selectionAsPrefab(): MapFragment | null {
  const f = run('clip.copy', {})?.result
  if (!f) { flash('Select something to save as a prefab'); return null }
  return run('prefab.transform', { fragment: f, op: 'center' })?.result ?? null
}

function uniqueName(name: string): string {
  const taken = new Set(ui.myPrefabs.value.map((p) => p.name))
  if (!taken.has(name)) return name
  let n = 2
  while (taken.has(`${name} ${n}`)) n++
  return `${name} ${n}`
}

export function savePrefab(f: MapFragment, name: string) {
  const p = { ...f, name: uniqueName(name.trim() || 'Prefab') }
  ui.myPrefabs.value = [...ui.myPrefabs.value, p].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))
  flash(`Saved prefab ${p.name}`)
}

export function deletePrefab(name: string) {
  ui.myPrefabs.value = ui.myPrefabs.value.filter((p) => p.name !== name)
  flash(`Deleted prefab ${name}`)
}

/** Downloads every saved prefab as one JSON file (they live only in this browser otherwise). */
export function exportPrefabs() {
  const blob = new Blob([JSON.stringify(ui.myPrefabs.value, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = 'bsp1-prefabs.json'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}

const isFragment = (x: unknown): x is MapFragment => {
  const f = x as MapFragment
  return !!f && typeof f.name === 'string' && Array.isArray(f.vertices) && Array.isArray(f.linedefs) && Array.isArray(f.sidedefs) && Array.isArray(f.things)
}

/** Adds prefabs from an exported file (an array) or a single prefab, BSP-1's .json included. */
export async function importPrefabs(file: File) {
  let data: unknown
  try { data = JSON.parse(await file.text()) } catch { flash(`${file.name} isn't JSON`, true); return }
  const list = (Array.isArray(data) ? data : [data]).filter(isFragment)
  if (!list.length) { flash(`No prefabs in ${file.name}`, true); return }
  for (const f of list) savePrefab(f, f.name)
  flash(`Imported ${list.length} prefab${list.length === 1 ? '' : 's'}`)
}

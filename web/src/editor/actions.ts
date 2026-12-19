// Every editor action in one table: the menus, the toolbar, the shortcut list and the keyboard all
// read it. To add a feature to the web UI, add an entry here (and, if it needs the core, a command
// in commands.ts). Keys follow BSP-1's MapCanvasView.keyDown and app menus.
//
// Key syntax: "Mod" is ⌘ on macOS and Ctrl elsewhere; combine with "+", e.g. "Mod+Shift+z".
// Single characters are matched case-insensitively against `event.key`.

import { run, state, saveFile, flash } from '../core/core'
import { ui, selection, mode, snapped, cameraMark, GRID_SIZES, DRAW_SHAPES } from './store'
import type { EditMode } from '../core/types'
import { playTest } from '../play/play'
import { beginPlacement, selectionAsPrefab } from './prefabs'

export interface Action {
  id: string
  title: string
  group: 'File' | 'Edit' | 'Select' | 'Mode' | 'Map' | 'Lines' | 'Sectors' | 'Things' | 'View'
  keys?: string[]
  /** Disabled (greyed, keys ignored) when this returns false. */
  when?: () => boolean
  run: () => void
}

const hasSel = () => selection.value.length > 0
const inModeWithSel = (m: EditMode) => () => mode.value === m && hasSel()

export function setMode(m: EditMode) {
  run('sel.mode', { mode: m })
  ui.drawTool.value = false
}

export function cycleGrid(dir: number) {
  const i = GRID_SIZES.indexOf(ui.gridSize.value)
  ui.gridSize.value = GRID_SIZES[Math.max(0, Math.min(GRID_SIZES.length - 1, (i < 0 ? 5 : i) + dir))]
  flash(`Grid ${ui.gridSize.value}`)
}

export function focusSelection() {
  const r = run('sel.bounds', {})?.result
  if (r) ui.focusRequest.value = r
}

export function copySelection(cut = false) {
  const f = run(cut ? 'clip.cut' : 'clip.copy', {})?.result
  if (f) { ui.clipboard.value = f; flash(`${cut ? 'Cut' : 'Copied'} ${f.name === 'Selection' ? 'selection' : f.name}`) }
  else flash('Nothing to copy')
}

/** ⌘V (BSP-1: pasteFromClipboard): picks up the clipboard as a ghost that follows the pointer. */
export function pickUpClipboard() {
  const f = ui.clipboard.value
  if (!f) { flash('Clipboard is empty'); return }
  beginPlacement(f)
}

/** Drops the clipboard straight at a point (context menu "Paste Here"). */
export function paste(at = ui.cursor.value) {
  const f = ui.clipboard.value
  if (!f) { flash('Clipboard is empty'); return }
  run('clip.paste', { fragment: f, x: at.x, y: at.y, grid: ui.snap.value ? ui.gridSize.value : undefined })
}

export function insertThing(at = ui.cursor.value, type = ui.lastThingType.value) {
  const p = snapped(at)
  noteThingType(type)
  run('thing.insert', { x: p.x, y: p.y, type })
}

/** BSP-1: EditorDocument.noteThingType: the type to insert next, and the Recent row. */
export function noteThingType(t: number) {
  ui.lastThingType.value = t
  ui.recentThings.value = [t, ...ui.recentThings.value.filter((x) => x !== t)].slice(0, 8)
}

/** BSP-1: EditorDocument.pickUpThing: the thing follows the pointer until clicked down
 *  (Alt-click places several, Esc drops it). */
export function pickUpThing(t: number) {
  noteThingType(t)
  ui.show3D.value = false
  ui.drawTool.value = false
  ui.placement.value = null
  ui.heldThing.value = t
}

export function open3D(at?: { x: number; y: number }, yaw?: number) {
  const c = cameraMark.value
  ui.camera3D.value = { x: at?.x ?? c.x, y: at?.y ?? c.y, yaw: yaw ?? c.yaw }
  ui.drawTool.value = false
  ui.show3D.value = true
}

export const actions: Action[] = [
  // File
  { id: 'file.new', title: 'New Map', group: 'File', run: () => run('map.add', {}) },
  { id: 'file.open', title: 'Open WAD…', group: 'File', keys: ['Mod+o'], run: () => document.getElementById('open-wad')?.click() },
  { id: 'file.iwad', title: 'Set IWAD…', group: 'File', run: () => document.getElementById('open-iwad')?.click() },
  { id: 'file.save', title: 'Save (Download)', group: 'File', keys: ['Mod+s'], run: saveFile },
  { id: 'map.rename', title: 'Rename Map…', group: 'File', run: () => (ui.dialog.value = 'rename') },

  // Edit
  { id: 'edit.undo', title: 'Undo', group: 'Edit', keys: ['Mod+z'], when: () => !!state.value?.canUndo, run: () => run('edit.undo', {}) },
  { id: 'edit.redo', title: 'Redo', group: 'Edit', keys: ['Mod+Shift+z', 'Mod+y'], when: () => !!state.value?.canRedo, run: () => run('edit.redo', {}) },
  { id: 'edit.cut', title: 'Cut', group: 'Edit', keys: ['Mod+x'], when: hasSel, run: () => copySelection(true) },
  { id: 'edit.copy', title: 'Copy', group: 'Edit', keys: ['Mod+c'], when: hasSel, run: () => copySelection() },
  { id: 'edit.paste', title: 'Paste at Pointer', group: 'Edit', keys: ['Mod+v'], when: () => !!ui.clipboard.value, run: pickUpClipboard },
  { id: 'edit.delete', title: 'Delete', group: 'Edit', keys: ['Delete', 'Backspace'], when: hasSel, run: () => run('edit.delete', {}) },
  { id: 'edit.find', title: 'Find & Replace…', group: 'Edit', keys: ['Mod+f'], run: () => (ui.dialog.value = 'find') },

  // Select
  { id: 'sel.all', title: 'Select All', group: 'Select', keys: ['Mod+a'], run: () => run('sel.all', {}) },
  { id: 'sel.none', title: 'Select None', group: 'Select', keys: ['Mod+d'], run: () => run('sel.none', {}) },
  { id: 'sel.invert', title: 'Invert Selection', group: 'Select', keys: ['Mod+i'], run: () => run('sel.invert', {}) },

  // Modes & tools
  { id: 'mode.vertices', title: 'Vertices', group: 'Mode', keys: ['v', '1'], run: () => setMode('vertices') },
  { id: 'mode.linedefs', title: 'Linedefs', group: 'Mode', keys: ['l', '2'], run: () => setMode('linedefs') },
  { id: 'mode.sectors', title: 'Sectors', group: 'Mode', keys: ['s', '3'], run: () => setMode('sectors') },
  { id: 'mode.things', title: 'Things', group: 'Mode', keys: ['t', '4'], run: () => setMode('things') },
  { id: 'tool.draw', title: 'Draw Tool', group: 'Mode', keys: ['d'], run: () => (ui.drawTool.value = !ui.drawTool.value) },
  {
    id: 'tool.shape', title: 'Next Draw Shape', group: 'Mode', keys: ['Tab'], when: () => ui.drawTool.value,
    run: () => { const i = DRAW_SHAPES.indexOf(ui.drawShape.value); ui.drawShape.value = DRAW_SHAPES[(i + 1) % DRAW_SHAPES.length] },
  },

  // Map
  { id: 'map.door', title: 'Door Builder…', group: 'Map', keys: ['o', 'Mod+Alt+d'], when: hasSel, run: () => (ui.dialog.value = 'door') },
  { id: 'map.prefabs', title: 'Prefab Library…', group: 'Map', run: () => (ui.dialog.value = 'prefabs') },
  { id: 'map.savePrefab', title: 'Save Selection as Prefab…', group: 'Map', when: hasSel, run: () => { if (selectionAsPrefab()) ui.dialog.value = 'savePrefab' } },
  { id: 'map.nudgeL', title: 'Nudge Left', group: 'Map', keys: ['ArrowLeft'], when: hasSel, run: () => nudge(-1, 0) },
  { id: 'map.nudgeR', title: 'Nudge Right', group: 'Map', keys: ['ArrowRight'], when: hasSel, run: () => nudge(1, 0) },
  { id: 'map.nudgeU', title: 'Nudge Up', group: 'Map', keys: ['ArrowUp'], when: hasSel, run: () => nudge(0, 1) },
  { id: 'map.nudgeD', title: 'Nudge Down', group: 'Map', keys: ['ArrowDown'], when: hasSel, run: () => nudge(0, -1) },

  // Lines
  { id: 'lines.flip', title: 'Flip Linedefs', group: 'Lines', keys: ['f'], when: inModeWithSel('linedefs'), run: () => run('edit.flip', {}) },
  { id: 'lines.split', title: 'Split in Half', group: 'Lines', keys: ['x'], when: inModeWithSel('linedefs'), run: () => run('edit.split', {}) },
  {
    id: 'lines.curve', title: 'Curve Lines', group: 'Lines', when: inModeWithSel('linedefs'),
    run: () => { const c = ui.curve.value; run('edit.curve', { degrees: c.outward ? c.degrees : -c.degrees, segments: c.segments }); ui.curvePreview.value = false },
  },
  {
    id: 'lines.splitHere', title: 'Split Nearest Line Here', group: 'Lines', keys: ['i'], when: () => mode.value !== 'things' && mode.value !== 'sectors',
    run: () => { const c = ui.cursor.value; run('edit.splitAt', { x: c.x, y: c.y, radius: 16 / ui.zoom.value }) },
  },

  // Sectors
  { id: 'sectors.join', title: 'Join Sectors', group: 'Sectors', keys: ['Mod+j'], when: inModeWithSel('sectors'), run: () => run('sector.join', { merge: false }) },
  { id: 'sectors.merge', title: 'Merge Sectors', group: 'Sectors', keys: ['Mod+Shift+j'], when: inModeWithSel('sectors'), run: () => run('sector.join', { merge: true }) },
  { id: 'sectors.floorUp', title: 'Raise Floor 8', group: 'Sectors', keys: ['PageUp'], when: inModeWithSel('sectors'), run: () => run('sector.heights', { floor: 8, ceiling: 0 }) },
  { id: 'sectors.floorDown', title: 'Lower Floor 8', group: 'Sectors', keys: ['PageDown'], when: inModeWithSel('sectors'), run: () => run('sector.heights', { floor: -8, ceiling: 0 }) },
  { id: 'sectors.ceilUp', title: 'Raise Ceiling 8', group: 'Sectors', keys: ['Shift+PageUp'], when: inModeWithSel('sectors'), run: () => run('sector.heights', { floor: 0, ceiling: 8 }) },
  { id: 'sectors.ceilDown', title: 'Lower Ceiling 8', group: 'Sectors', keys: ['Shift+PageDown'], when: inModeWithSel('sectors'), run: () => run('sector.heights', { floor: 0, ceiling: -8 }) },
  { id: 'sectors.darker', title: 'Darker / Rotate CCW', group: 'Sectors', keys: [','], when: hasSel, run: () => (mode.value === 'things' ? run('thing.rotate', { delta: 45 }) : run('sector.light', { delta: -16 })) },
  { id: 'sectors.brighter', title: 'Brighter / Rotate CW', group: 'Sectors', keys: ['.'], when: hasSel, run: () => (mode.value === 'things' ? run('thing.rotate', { delta: -45 }) : run('sector.light', { delta: 16 })) },

  // Things
  { id: 'things.insert', title: 'Insert Thing at Pointer', group: 'Things', keys: ['Insert'], run: () => insertThing() },
  { id: 'things.duplicate', title: 'Duplicate Things', group: 'Things', keys: ['Mod+Shift+d'], when: inModeWithSel('things'), run: () => run('thing.duplicate', { offset: ui.gridSize.value }) },
  { id: 'things.pick', title: 'Thing Palette…', group: 'Things', run: () => (ui.dialog.value = 'thing') },

  // View
  { id: 'play.start', title: 'Play-test Map', group: 'View', keys: ['Mod+r'], run: () => void playTest() },
  { id: 'play.camera', title: 'Play-test from 3D Camera', group: 'View', keys: ['Alt+Mod+r'], run: () => void playTest(true) },
  { id: 'view.3d', title: '3D Preview', group: 'View', keys: ['`'], run: () => (ui.show3D.value ? (ui.show3D.value = false) : open3D()) },
  { id: 'view.frame', title: 'Frame Map', group: 'View', keys: ['h', 'Home'], run: () => ui.frameRequest.value++ },
  { id: 'view.focus', title: 'Zoom to Selection', group: 'View', keys: ['z'], when: hasSel, run: focusSelection },
  { id: 'view.textures', title: 'Show Textures', group: 'View', keys: ['p'], run: () => (ui.showTextures.value = !ui.showTextures.value) },
  { id: 'view.snap', title: 'Snap to Grid', group: 'View', keys: ['g'], run: () => { ui.snap.value = !ui.snap.value; flash(ui.snap.value ? 'Snap On' : 'Snap Off') } },
  { id: 'view.gridDown', title: 'Smaller Grid', group: 'View', keys: ['['], run: () => cycleGrid(-1) },
  { id: 'view.gridUp', title: 'Larger Grid', group: 'View', keys: [']'], run: () => cycleGrid(1) },
  { id: 'view.shortcuts', title: 'Keyboard Shortcuts', group: 'View', keys: ['?'], run: () => (ui.dialog.value = 'shortcuts') },
  { id: 'view.about', title: 'About BSP-1 Web', group: 'View', run: () => (ui.dialog.value = 'about') },
]

function nudge(dx: number, dy: number) {
  const g = ui.gridSize.value
  run('edit.move', { dx: dx * g, dy: dy * g, label: 'Nudge', merge: false })
}

export const actionById = new Map(actions.map((a) => [a.id, a]))

export function perform(id: string) {
  const a = actionById.get(id)
  if (a && (a.when?.() ?? true)) a.run()
}

export const isMac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** Turns a key spec into display text, e.g. "Mod+Shift+z" → "⇧⌘Z". */
export function keyLabel(k: string): string {
  const parts = k.split('+')
  const key = parts.pop()!
  const mods = new Set(parts)
  const names: Record<string, string> = { ArrowLeft: '←', ArrowRight: '→', ArrowUp: '↑', ArrowDown: '↓', Delete: '⌦', Backspace: '⌫', PageUp: 'PgUp', PageDown: 'PgDn', Tab: '⇥' }
  const k2 = names[key] ?? (key.length === 1 ? key.toUpperCase() : key)
  if (isMac) return (mods.has('Alt') ? '⌥' : '') + (mods.has('Shift') ? '⇧' : '') + (mods.has('Mod') ? '⌘' : '') + k2
  return [...(mods.has('Mod') ? ['Ctrl'] : []), ...(mods.has('Alt') ? ['Alt'] : []), ...(mods.has('Shift') ? ['Shift'] : []), k2].join('+')
}

/** Finds the action for a key event, honouring `when`. */
export function actionForEvent(e: KeyboardEvent): Action | undefined {
  const mod = isMac ? e.metaKey : e.ctrlKey
  for (const a of actions) {
    for (const k of a.keys ?? []) {
      const parts = k.split('+')
      const key = parts.pop()!
      const want = new Set(parts)
      if (want.has('Mod') !== mod || want.has('Alt') !== e.altKey) continue
      const single = key.length === 1
      // Shift is implied by characters like "?" so only enforce it for named keys and Mod combos.
      if ((!single || want.has('Mod')) && want.has('Shift') !== e.shiftKey) continue
      const match = single ? e.key.toLowerCase() === key.toLowerCase() : e.key === key
      if (match && (a.when?.() ?? true)) return a
    }
  }
  return undefined
}


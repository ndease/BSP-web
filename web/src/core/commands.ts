// Every command the Swift core answers, with its argument and result types.
// The Swift side is core/Sources/BSPWeb/Commands.swift. `npm test` checks that the two lists
// name the same commands, so a command added on one side and forgotten on the other fails CI.

import type {
  BlobRef, Catalog, DoorStyle, PlayResult, EditDefaults, EditMode, Issue, IssueTarget, MapData, MapFragment,
  ObjectKind, PatchValue, PictureInfo, Point, Rect, SceneInfo, SearchQuery, SurfaceRef,
} from './types'

type None = Record<string, never>

export interface Commands {
  'meta.commands': [None, string[]]
  'session.state': [None, null]

  'file.new': [None, null]
  'file.open': [{ data: BlobRef; name: string }, null]
  'file.setIWAD': [{ data?: BlobRef; name?: string }, null]
  'file.save': [None, { name: string; data: BlobRef }]

  'play.prepare': [{ camera?: { x: number; y: number; yaw: number } }, PlayResult]
  'map.get': [None, null]
  'map.open': [{ name: string }, null]
  'map.add': [{ name?: string }, null]
  'map.rename': [{ from: string; to: string }, string | null]
  'map.replace': [{ map: MapData }, null]

  'edit.undo': [None, null]
  'edit.redo': [None, null]

  'sel.mode': [{ mode: EditMode }, null]
  'sel.set': [{ items: number[] }, null]
  'sel.all': [None, null]
  'sel.none': [None, null]
  'sel.invert': [None, null]
  'sel.issue': [{ targets: IssueTarget[] }, Rect | null]
  'sel.hit': [{ x: number; y: number; radius: number; mode?: EditMode }, number | null]
  'sel.box': [Rect, number[]]
  'sel.bounds': [None, Rect | null]

  'edit.delete': [None, null]
  'edit.move': [{ dx: number; dy: number; label?: string; merge?: boolean }, null]
  'edit.flip': [None, null]
  'edit.split': [None, null]
  'edit.splitAt': [{ x: number; y: number; radius: number }, null]
  'edit.draw': [{ points: Point[]; closed: boolean }, null]
  'edit.shape': [{ shape: 'rectangle' | 'ellipse' | 'grid'; a: Point; b: Point; sides?: number; cols?: number; rows?: number }, null]
  'edit.curve': [{ degrees: number; segments: number }, null]
  'edit.curvePreview': [{ degrees: number; segments: number }, number[][]]
  'edit.props': [{ kind: ObjectKind; indices: number[]; patch: Record<string, PatchValue> }, null]
  'edit.defaults': [EditDefaults, null]
  'edit.snapToLine': [{ x: number; y: number; radius: number }, { line: number } | null]
  'edit.linePoint': [{ line: number; x: number; y: number; grid?: number }, Point]

  'sector.join': [{ merge: boolean }, null]
  'sector.gradient': [{ property: string }, null]
  'sector.step': [{ property: string; by?: number }, null]
  'sector.heights': [{ floor: number; ceiling: number }, null]
  'sector.light': [{ delta: number }, null]

  'thing.insert': [{ x: number; y: number; type: number; angle?: number }, null]
  'thing.duplicate': [{ offset: number }, null]
  'thing.rotate': [{ delta: number }, null]

  'door.build': [DoorStyle, null]
  'door.linkSwitch': [{ line: number }, null]
  'door.cancelSwitch': [None, null]

  'clip.copy': [None, MapFragment | null]
  'clip.cut': [None, MapFragment | null]
  'clip.paste': [{ fragment: MapFragment; x: number; y: number; grid?: number }, null]
  'prefab.list': [None, MapFragment[]]
  'prefab.transform': [{ fragment: MapFragment; op: 'rotate' | 'mirror' | 'center' }, MapFragment]

  'search.find': [SearchQuery, number[]]
  'search.replace': [SearchQuery, number]

  'check.run': [None, Issue[]]
  'check.renderLimits': [None, Issue[]]

  'res.catalog': [None, Catalog]
  'res.picture': [{ kind: 'texture' | 'flat' | 'sprite'; name: string; indexed?: boolean }, PictureInfo | null]
  'res.colormap': [None, BlobRef]

  'scene.build': [None, SceneInfo]
  'scene.walk': [{ x: number; y: number; dx: number; dy: number; feet: number; collide: boolean }, { x: number; y: number; floor?: number; ceiling?: number }]
  'scene.pick': [{ ox: number; oy: number; oz: number; dx: number; dy: number; dz: number }, { surface: SurfaceRef; x: number; y: number; z: number; distance: number } | null]
  'surface.setTexture': [{ surfaces: SurfaceRef[]; name: string }, null]
  'surface.texture': [SurfaceRef, string | null]
  'surface.align': [SurfaceRef, null]
}

export type CommandName = keyof Commands
export type ArgsOf<K extends CommandName> = Commands[K][0]
export type ResultOf<K extends CommandName> = Commands[K][1]

/** Runtime list of the names above (TypeScript types vanish at runtime). */
export const COMMAND_NAMES = [
  'meta.commands', 'session.state',
  'file.new', 'file.open', 'file.setIWAD', 'file.save',
  'play.prepare',
  'map.get', 'map.open', 'map.add', 'map.rename', 'map.replace',
  'edit.undo', 'edit.redo',
  'sel.mode', 'sel.set', 'sel.all', 'sel.none', 'sel.invert', 'sel.issue', 'sel.hit', 'sel.box', 'sel.bounds',
  'edit.delete', 'edit.move', 'edit.flip', 'edit.split', 'edit.splitAt', 'edit.draw', 'edit.shape', 'edit.curve',
  'edit.curvePreview', 'edit.props', 'edit.defaults', 'edit.snapToLine', 'edit.linePoint',
  'sector.join', 'sector.gradient', 'sector.step', 'sector.heights', 'sector.light',
  'thing.insert', 'thing.duplicate', 'thing.rotate',
  'door.build', 'door.linkSwitch', 'door.cancelSwitch',
  'clip.copy', 'clip.cut', 'clip.paste', 'prefab.list', 'prefab.transform',
  'search.find', 'search.replace',
  'check.run', 'check.renderLimits',
  'res.catalog', 'res.picture', 'res.colormap',
  'scene.build', 'scene.walk', 'scene.pick', 'surface.setTexture', 'surface.texture', 'surface.align',
] as const satisfies readonly CommandName[]

// Compile-time check that COMMAND_NAMES covers every key of Commands.
type Missing = Exclude<CommandName, (typeof COMMAND_NAMES)[number]>
const _complete: Missing extends never ? true : Missing = true
void _complete

// TypeScript twins of the JSON the Swift core sends (core/Sources/BSPWeb/DTO.swift).
// The map structs mirror BSPCore's Codable types in BSP-1 (Sources/BSPCore/Map/MapData.swift).

export interface Vertex { x: number; y: number }
export interface Linedef { v1: number; v2: number; flags: number; special: number; tag: number; front?: number; back?: number }
export interface Sidedef { xOffset: number; yOffset: number; upper: string; lower: string; middle: string; sector: number }
export interface Sector {
  floorHeight: number; ceilingHeight: number; floorTexture: string; ceilingTexture: string
  light: number; special: number; tag: number
}
export interface Thing { x: number; y: number; angle: number; type: number; flags: number }

export interface MapData {
  name: string
  vertices: Vertex[]
  linedefs: Linedef[]
  sidedefs: Sidedef[]
  sectors: Sector[]
  things: Thing[]
  /** Per sector: closed outlines, each flattened x0, y0, x1, y1, … */
  loops?: number[][][]
}

export type EditMode = 'vertices' | 'linedefs' | 'sectors' | 'things'
export const EDIT_MODES: EditMode[] = ['vertices', 'linedefs', 'sectors', 'things']

export interface EditDefaults {
  wall: string; upper: string; lower: string; floor: string; ceiling: string
  floorHeight: number; ceilingHeight: number; light: number
}

export interface SessionState {
  rev: number
  resourceRev: number
  fileName: string
  fileKind: 'IWAD' | 'PWAD'
  maps: { name: string; format: string }[]
  mapName: string
  mode: EditMode
  /** In the order it was made. */
  selection: number[]
  canUndo: boolean
  canRedo: boolean
  undoLabel?: string
  redoLabel?: string
  dirty: boolean
  /** A one-shot status message from the last command ('' when none). */
  status: string
  pendingDoorSwitch?: { tag: number; special: number; doors: number }
  iwadName?: string
  game?: 'doom1' | 'doom2'
  freeMapNames: string[]
  defaults: EditDefaults
  hasResources: boolean
}

export interface Point { x: number; y: number }
export interface Rect { minX: number; minY: number; maxX: number; maxY: number }
export interface BlobRef { blob: number }

export type IssueTargetKind = 'vertex' | 'linedef' | 'sector' | 'thing' | 'map'
export interface IssueTarget { kind: IssueTargetKind; index?: number }
export interface Issue { severity: 'info' | 'warning' | 'error'; message: string; targets: IssueTarget[] }

export type ObjectKind = 'vertex' | 'linedef' | 'sidedef' | 'sector' | 'thing'
export type PatchValue = number | string | { add: number } | { set: number } | { clear: number }

export interface DoorStyle {
  face: string; track: string; key: 'none' | 'blue' | 'yellow' | 'red'
  behavior: 'openWaitClose' | 'stayOpen'; fast: boolean; depth: number; remote: boolean; switchRepeats: boolean
}

export interface SearchQuery {
  kind: string; value: string; wallParts?: ('upper' | 'middle' | 'lower')[]
  floors?: boolean; ceilings?: boolean; withinSelection?: boolean; replacement?: string
}

/** BSPCore's MapFragment (Codable), used for copy/paste and prefabs. Opaque to the UI. */
export interface MapFragment {
  name: string; vertices: Vertex[]; linedefs: Linedef[]; things: Thing[]
  /** A side whose sector is -1 is open: on paste it joins whatever room surrounds it. */
  sidedefs: Sidedef[]; sectors: unknown[]
  [k: string]: unknown
}

export interface ThingDef { type: number; name: string; category: string; radius: number; sprite?: string; doom2Only: boolean }
export interface Catalog {
  textures: { name: string; width: number; height: number }[]
  flats: string[]
  palette: number[]
  things: ThingDef[]
  thingCategories: string[]
  specials: { id: number; trigger: string; name: string; category: string; usesTag: boolean }[]
  sectorTypes: { id: number; name: string }[]
  lineFlags: { bit: number; name: string; short: string }[]
  thingFlags: { bit: number; name: string; short: string }[]
  sectorProperties: string[]
  searchKinds: string[]
}

export interface PictureInfo { width: number; height: number; leftOffset: number; topOffset: number; pixels: BlobRef }

export interface SceneBatch { key: string; start: number; count: number }
export interface SceneSprite {
  x: number; y: number; z: number; key: string; width: number; height: number
  leftOffset: number; topOffset: number; light: number; hanging: boolean
}
export interface SceneInfo { batches: SceneBatch[]; sprites: SceneSprite[]; skyKey: string; vertices: BlobRef; surfaceCount: number }

export interface SurfaceRef { kind: 'wall' | 'floor' | 'ceiling'; line?: number; front?: boolean; part?: 'upper' | 'middle' | 'lower'; sector?: number }

// MARK: Test play (Session+Play.swift)

export type PlayIWAD = 'document' | 'iwad' | 'freedoom2'
export interface PlayPlan { data: BlobRef; map: string; iwad: PlayIWAD; iwadName: string; args: string[] }
/** Exactly one of plan / problem. A problem is a map name the game can't start. */
export interface PlayResult { plan?: PlayPlan; problem?: { message: string; suggestion?: string } }

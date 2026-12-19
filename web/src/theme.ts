// BSP-1's visual language (BSP-1: Sources/BSP1/App/Theme.swift): matte graphite surfaces, warm
// off-white print, one signal-orange accent. CSS variables in styles.css carry the same values.

export const C = {
  canvas: '#0C0C0D',
  gridMinor: '#1A1A1C',
  gridMajor: '#26262A',
  gridDot: '#3A3A3F',
  axis: '#34343A',
  oneSided: '#ECE9E2',
  twoSided: '#6E6C67',
  special: '#4C8DFF',
  tagged: '#34C77B',
  vertex: '#4C8DFF',
  selection: '#FF5A1F',
  selectionFill: 'rgba(255,90,31,0.18)',
  hover: '#FFD2B8',
  hoverFill: 'rgba(255,255,255,0.06)',
  draw: '#FF5A1F',
  text: '#ECE9E2',
  textDim: '#8D8B85',
  danger: '#FF3B4A',
}

export const thingColors: Record<string, string> = {
  Players: '#34C77B',
  Monsters: '#FF3B4A',
  Weapons: '#FFB020',
  Ammo: '#C9A35B',
  'Health & Armor': '#4C8DFF',
  Powerups: '#B57BFF',
  Keys: '#FF5AC8',
  Obstacles: '#9A9890',
  Lights: '#FFE27A',
  Decoration: '#6E6C67',
  Other: '#ECE9E2',
}

export const modeColors = { vertices: '#4C8DFF', linedefs: '#ECE9E2', sectors: '#34C77B', things: '#FFB020' } as const

export const MONO = 'ui-monospace, "SF Mono", Menlo, Consolas, monospace'

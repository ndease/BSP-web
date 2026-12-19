// The 2D map view: drawing and pointer handling. A port of BSP-1's
// Sources/BSP1/Canvas/MapCanvasView.swift. Geometry rules (snapping onto lines, merging dropped
// vertices, hit testing) come from the Swift core; this file only draws and routes input.

import { effect } from '@preact/signals'
import { core, run, map as mapSignal, state, catalog, flash } from '../core/core'
import type { MapData, Point, Rect, ThingDef } from '../core/types'
import { ui, selection, selectionSet, mode, snapped, cameraMark } from '../editor/store'
import { insertThing, open3D, paste, copySelection, focusSelection } from '../editor/actions'
import { placementOffset, selectionAsPrefab, cancelPlacement, rotatePlacement, mirrorPlacement, commitPlacement } from '../editor/prefabs'
import { contextMenu, type MenuEntry } from '../editor/contextMenu'
import { playTest } from '../play/play'
import { C, thingColors, MONO } from '../theme'
import { picture, flatPattern } from './pictures'

type Drag =
  | { kind: 'none' }
  | { kind: 'pending'; start: Point; hit: number | null; additive: boolean }
  | { kind: 'box'; start: Point; current: Point; additive: boolean }
  | { kind: 'move'; anchor: Point; grab: Point; delta: Point }
  | { kind: 'pan'; last: Point }
  | { kind: 'camera'; grab: Point }
  | { kind: 'cameraAim' }

interface DrawSnap { point: Point; vertex?: number; linedef?: number }

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y)

export class MapCanvasController {
  readonly canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private cx = 0
  private cy = 0
  private scale = 0.5
  private w = 0
  private h = 0
  private dpr = 1

  private drag: Drag = { kind: 'none' }
  private drawPoints: Point[] = []
  private shapeStart: Point | null = null
  private shapeDragged = false
  private spaceDown = false
  private altDown = false
  private shiftDown = false
  private dropThingType: number | null = null

  private sectorPaths: (Path2D | null)[] = []
  private sectorBoxes: Rect[] = []
  private pathsFor: MapData | null = null
  private curvePreview: number[][] = []
  private thingDefs = new Map<number, ThingDef>()
  private frame = 0
  private disposers: (() => void)[] = []
  private framedFor = ''

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')!
    const ro = new ResizeObserver(() => this.resize())
    ro.observe(canvas)
    this.disposers.push(() => ro.disconnect())
    this.bindEvents()
    this.disposers.push(effect(() => {
      // Redraw whenever anything drawn changes.
      void mapSignal.value; void state.value; void catalog.value
      void ui.gridSize.value; void ui.showTextures.value; void ui.drawTool.value; void ui.drawShape.value
      void ui.hover.value; void ui.camera3D.value; void ui.heldThing.value; void ui.placement.value; void ui.curvePreview.value; void ui.curve.value
      void ui.ellipseSides.value; void ui.gridCols.value; void ui.gridRows.value
      this.invalidate()
    }))
    this.disposers.push(effect(() => {
      const defs = catalog.value?.things ?? []
      this.thingDefs = new Map(defs.map((d) => [d.type, d]))
    }))
    this.disposers.push(effect(() => { if (ui.frameRequest.value) requestAnimationFrame(() => this.frameMap()) }))
    this.disposers.push(effect(() => {
      const r = ui.focusRequest.value
      if (r) { this.frameRect(r, 2); ui.focusRequest.value = null }
    }))
    // Frame each newly opened map.
    this.disposers.push(effect(() => {
      const s = state.value
      const key = s ? `${s.fileName}/${s.mapName}` : ''
      if (key && key !== this.framedFor) { this.framedFor = key; requestAnimationFrame(() => this.frameMap()) }
    }))
    // Leaving the draw tool drops any half-drawn path.
    this.disposers.push(effect(() => {
      if (!ui.drawTool.value || ui.drawShape.value !== 'lines') this.drawPoints = []
      if (!ui.drawTool.value || ui.drawShape.value === 'lines') this.shapeStart = null
    }))
    this.disposers.push(effect(() => {
      void selection.value; void mapSignal.value
      this.curvePreview = ui.curvePreview.value && mode.value === 'linedefs' ? this.fetchCurvePreview() : []
      this.invalidate()
    }))
  }

  dispose() { this.disposers.forEach((d) => d()); cancelAnimationFrame(this.frame) }

  private fetchCurvePreview(): number[][] {
    const c = ui.curve.value
    try { return core().call('edit.curvePreview', { degrees: c.outward ? c.degrees : -c.degrees, segments: c.segments }).result } catch { return [] }
  }

  // MARK: Transforms (world y is up, screen y is down)

  private toView(p: Point): Point { return { x: (p.x - this.cx) * this.scale + this.w / 2, y: this.h / 2 - (p.y - this.cy) * this.scale } }
  private toWorld(p: Point): Point { return { x: (p.x - this.w / 2) / this.scale + this.cx, y: (this.h / 2 - p.y) / this.scale + this.cy } }
  private get pickRadius() { return 8 / this.scale }
  private get visible(): Rect {
    const a = this.toWorld({ x: 0, y: this.h }), b = this.toWorld({ x: this.w, y: 0 })
    return { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y }
  }

  private resize() {
    const r = this.canvas.getBoundingClientRect()
    this.dpr = window.devicePixelRatio || 1
    this.w = r.width; this.h = r.height
    this.canvas.width = Math.max(1, Math.round(r.width * this.dpr))
    this.canvas.height = Math.max(1, Math.round(r.height * this.dpr))
    this.render()
  }

  frameMap() {
    const m = mapSignal.value
    if (!m) return
    const r: Rect = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
    for (const v of m.vertices) include(r, v)
    for (const t of m.things) include(r, t)
    this.frameRect(r.minX > r.maxX ? { minX: -512, minY: -512, maxX: 512, maxY: 512 } : r, 1.5)
  }

  frameRect(r: Rect, maxScale: number) {
    if (this.w < 10 || this.h < 10) return
    const w = Math.max(r.maxX - r.minX, 64), h = Math.max(r.maxY - r.minY, 64)
    this.scale = Math.min(maxScale, Math.min(this.w / (w * 1.15), this.h / (h * 1.15)))
    this.cx = (r.minX + r.maxX) / 2; this.cy = (r.minY + r.maxY) / 2
    ui.zoom.value = this.scale
    this.invalidate()
  }

  private zoomBy(f: number, at: Point) {
    const before = this.toWorld(at)
    this.scale = Math.max(0.01, Math.min(64, this.scale * f))
    const after = this.toWorld(at)
    this.cx += before.x - after.x; this.cy += before.y - after.y
    ui.zoom.value = this.scale
    this.invalidate()
  }

  invalidate() {
    if (this.frame) return
    this.frame = requestAnimationFrame(() => { this.frame = 0; this.render() })
  }

  private thingDef(type: number): ThingDef {
    return this.thingDefs.get(type) ?? { type, name: `Unknown (${type})`, category: 'Other', radius: 16, doom2Only: false }
  }

  // MARK: Rendering

  private render() {
    const ctx = this.ctx
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0)
    ctx.fillStyle = C.canvas
    ctx.fillRect(0, 0, this.w, this.h)
    const m = this.displayMap()
    if (!m) return
    this.drawGrid()
    this.rebuildSectorPaths(m)
    this.drawSectors(m)
    this.drawLinedefs(m)
    this.drawVertices(m)
    this.drawThings(m)
    this.drawOverlays(m)
    this.drawCameraMark()
  }

  /** The map as drawn: during a move drag, the selection shifted by the drag (applied on drop). */
  private displayMap(): MapData | null {
    const m = mapSignal.value
    if (!m || this.drag.kind !== 'move') return m
    const { x: dx, y: dy } = this.drag.delta
    if (!dx && !dy) return m
    const sel = selectionSet.value
    if (mode.value === 'things') {
      return { ...m, things: m.things.map((t, i) => (sel.has(i) ? { ...t, x: t.x + dx, y: t.y + dy } : t)) }
    }
    const verts = new Set<number>()
    if (mode.value === 'vertices') sel.forEach((v) => verts.add(v))
    else if (mode.value === 'linedefs') sel.forEach((l) => { const L = m.linedefs[l]; if (L) { verts.add(L.v1); verts.add(L.v2) } })
    else {
      m.linedefs.forEach((L) => {
        const fs = L.front !== undefined ? m.sidedefs[L.front]?.sector : undefined
        const bs = L.back !== undefined ? m.sidedefs[L.back]?.sector : undefined
        if ((fs !== undefined && sel.has(fs)) || (bs !== undefined && sel.has(bs))) { verts.add(L.v1); verts.add(L.v2) }
      })
    }
    return { ...m, loops: undefined, vertices: m.vertices.map((v, i) => (verts.has(i) ? { x: v.x + dx, y: v.y + dy } : v)) }
  }

  private drawGrid() {
    const ctx = this.ctx, vis = this.visible, g = ui.gridSize.value, gpx = g * this.scale
    let major = g * 8
    while (major * this.scale < 48) major *= 2
    ctx.lineWidth = 1
    ctx.strokeStyle = C.gridMajor
    ctx.beginPath()
    for (let x = Math.floor(vis.minX / major) * major; x <= vis.maxX; x += major) {
      const px = Math.round(this.toView({ x, y: 0 }).x) + 0.5
      ctx.moveTo(px, 0); ctx.lineTo(px, this.h)
    }
    for (let y = Math.floor(vis.minY / major) * major; y <= vis.maxY; y += major) {
      const py = Math.round(this.toView({ x: 0, y }).y) + 0.5
      ctx.moveTo(0, py); ctx.lineTo(this.w, py)
    }
    ctx.stroke()
    if (gpx >= 14) {
      ctx.fillStyle = C.gridDot
      const d = gpx > 40 ? 2 : 1.5
      for (let x = Math.floor(vis.minX / g) * g; x <= vis.maxX; x += g) {
        const px = this.toView({ x, y: 0 }).x
        for (let y = Math.floor(vis.minY / g) * g; y <= vis.maxY; y += g) {
          ctx.fillRect(px - d / 2, this.toView({ x: 0, y }).y - d / 2, d, d)
        }
      }
    } else if (gpx >= 6) {
      ctx.strokeStyle = C.gridMinor
      ctx.beginPath()
      for (let x = Math.floor(vis.minX / g) * g; x <= vis.maxX; x += g) {
        const px = Math.round(this.toView({ x, y: 0 }).x) + 0.5
        ctx.moveTo(px, 0); ctx.lineTo(px, this.h)
      }
      for (let y = Math.floor(vis.minY / g) * g; y <= vis.maxY; y += g) {
        const py = Math.round(this.toView({ x: 0, y }).y) + 0.5
        ctx.moveTo(0, py); ctx.lineTo(this.w, py)
      }
      ctx.stroke()
    }
    const o = this.toView({ x: 0, y: 0 })
    ctx.strokeStyle = C.axis
    ctx.beginPath()
    ctx.moveTo(Math.round(o.x) + 0.5, 0); ctx.lineTo(Math.round(o.x) + 0.5, this.h)
    ctx.moveTo(0, Math.round(o.y) + 0.5); ctx.lineTo(this.w, Math.round(o.y) + 0.5)
    ctx.stroke()
  }

  private rebuildSectorPaths(m: MapData) {
    if (this.pathsFor === m) return
    this.pathsFor = m
    this.sectorBoxes = m.sectors.map(() => ({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }))
    const has = new Array(m.sectors.length).fill(false)
    for (const L of m.linedefs) {
      for (const sd of [L.front, L.back]) {
        if (sd === undefined) continue
        const s = m.sidedefs[sd]?.sector
        if (s === undefined || s >= m.sectors.length) continue
        has[s] = true
        include(this.sectorBoxes[s], m.vertices[L.v1]); include(this.sectorBoxes[s], m.vertices[L.v2])
      }
    }
    this.sectorPaths = m.sectors.map((_, s) => {
      if (!has[s]) return null
      const p = new Path2D()
      const loops = m.loops?.[s]
      if (loops) {
        for (const loop of loops) {
          for (let i = 0; i < loop.length; i += 2) (i ? p.lineTo(loop[i], loop[i + 1]) : p.moveTo(loop[i], loop[i + 1]))
          p.closePath()
        }
      } else {
        // While dragging, loops aren't recomputed: fill from the sector's lines (even-odd works
        // for simple rooms; the exact outline returns on drop).
        return null
      }
      return p
    })
  }

  private withWorld(f: () => void) {
    const ctx = this.ctx
    ctx.save()
    ctx.setTransform(this.dpr * this.scale, 0, 0, -this.dpr * this.scale,
      this.dpr * (this.w / 2 - this.cx * this.scale), this.dpr * (this.h / 2 + this.cy * this.scale))
    f()
    ctx.restore()
  }

  private tagHighlightSectors(m: MapData): Set<number> {
    if (mode.value !== 'linedefs') return new Set()
    const tags = new Set(selection.value.map((l) => m.linedefs[l]?.tag).filter((t) => t))
    if (!tags.size) return new Set()
    return new Set(m.sectors.flatMap((s, i) => (tags.has(s.tag) ? [i] : [])))
  }

  private tagHighlightLines(m: MapData): Set<number> {
    if (mode.value !== 'sectors') return new Set()
    const tags = new Set(selection.value.map((s) => m.sectors[s]?.tag).filter((t) => t))
    if (!tags.size) return new Set()
    return new Set(m.linedefs.flatMap((l, i) => (tags.has(l.tag) ? [i] : [])))
  }

  private drawSectors(m: MapData) {
    const ctx = this.ctx, vis = this.visible
    const inSectors = mode.value === 'sectors'
    const hover = inSectors ? ui.hover.value : null
    const sel = selectionSet.value
    const tagged = this.tagHighlightSectors(m)
    const textures = ui.showTextures.value
    this.withWorld(() => {
      if (inSectors && textures && this.scale > 0.18) {
        this.sectorPaths.forEach((p, i) => {
          if (!p || !intersects(this.sectorBoxes[i], vis)) return
          const pat = flatPattern(ctx, m.sectors[i].floorTexture)
          if (!pat) return
          pat.setTransform(new DOMMatrix().scale(1, -1))
          ctx.globalAlpha = 0.42 * Math.max(64, m.sectors[i].light) / 255
          ctx.fillStyle = pat
          ctx.fill(p, 'evenodd')
        })
        ctx.globalAlpha = 1
      }
      this.sectorPaths.forEach((p, i) => {
        if (!p || !intersects(this.sectorBoxes[i], vis)) return
        let fill: string | null = null
        if (inSectors && sel.has(i)) fill = C.selectionFill
        else if (hover === i) fill = C.hoverFill
        else if (tagged.has(i)) fill = 'rgba(52,199,123,0.26)'
        else if (inSectors && !textures) fill = `rgba(255,255,255,${0.015 + 0.05 * m.sectors[i].light / 255})`
        if (!fill) return
        ctx.fillStyle = fill
        ctx.fill(p, 'evenodd')
      })
    })
  }

  private sectorOf(m: MapData, sd: number | undefined) { return sd === undefined ? undefined : m.sidedefs[sd]?.sector }

  private drawLinedefs(m: MapData) {
    const ctx = this.ctx, vis = this.visible
    const isLines = mode.value === 'linedefs'
    const sel = selectionSet.value
    const selSectors = mode.value === 'sectors' ? sel : new Set<number>()
    const tagLines = this.tagHighlightLines(m)
    const showTicks = isLines && this.scale > 0.25
    const paths = { one: new Path2D(), two: new Path2D(), special: new Path2D(), sel: new Path2D(), ticks: new Path2D(), tagged: new Path2D() }
    m.linedefs.forEach((L, i) => {
      const a = m.vertices[L.v1], b = m.vertices[L.v2]
      if (!a || !b) return
      if (Math.max(a.x, b.x) < vis.minX || Math.min(a.x, b.x) > vis.maxX || Math.max(a.y, b.y) < vis.minY || Math.min(a.y, b.y) > vis.maxY) return
      const pa = this.toView(a), pb = this.toView(b)
      const fs = this.sectorOf(m, L.front), bs = this.sectorOf(m, L.back)
      let p: Path2D
      if (isLines && sel.has(i)) p = paths.sel
      else if (selSectors.size && ((fs !== undefined && selSectors.has(fs)) || (bs !== undefined && selSectors.has(bs)))) p = paths.sel
      else if (tagLines.has(i)) p = paths.tagged
      else if (L.special) p = paths.special
      else if (L.back !== undefined) p = paths.two
      else p = paths.one
      p.moveTo(pa.x, pa.y); p.lineTo(pb.x, pb.y)
      if (showTicks) {
        const len = Math.hypot(pb.x - pa.x, pb.y - pa.y)
        if (len > 14) {
          const mx = (pa.x + pb.x) / 2, my = (pa.y + pb.y) / 2
          // Front side is on the right of v1→v2.
          const nx = -(pb.y - pa.y) / len, ny = (pb.x - pa.x) / len
          const tl = Math.min(6, Math.max(3, len * 0.08))
          paths.ticks.moveTo(mx, my); paths.ticks.lineTo(mx + nx * tl, my + ny * tl)
        }
      }
    })
    ctx.lineCap = 'round'
    const stroke = (p: Path2D, c: string, w: number) => { ctx.strokeStyle = c; ctx.lineWidth = w; ctx.stroke(p) }
    stroke(paths.two, C.twoSided, 1)
    stroke(paths.one, C.oneSided, 1.25)
    stroke(paths.special, C.special, 1.25)
    stroke(paths.tagged, C.tagged, 3)
    stroke(paths.ticks, C.twoSided, 1)
    stroke(paths.sel, C.selection, 2)
    const h = ui.hover.value
    if (isLines && h !== null && m.linedefs[h]) {
      const L = m.linedefs[h]
      const pa = this.toView(m.vertices[L.v1]), pb = this.toView(m.vertices[L.v2])
      ctx.strokeStyle = C.hover; ctx.lineWidth = 3
      ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke()
    }
  }

  private drawVertices(m: MapData) {
    const isVerts = mode.value === 'vertices'
    if (!(isVerts || ui.drawTool.value || this.scale > 1.2)) return
    const ctx = this.ctx, vis = this.visible, sel = selectionSet.value
    const r = isVerts ? 2.5 : 1.75
    const normal = new Path2D(), selected = new Path2D()
    m.vertices.forEach((v, i) => {
      if (v.x < vis.minX || v.x > vis.maxX || v.y < vis.minY || v.y > vis.maxY) return
      const p = this.toView(v)
      if (isVerts && sel.has(i)) selected.rect(p.x - r - 1, p.y - r - 1, r * 2 + 2, r * 2 + 2)
      else normal.rect(p.x - r, p.y - r, r * 2, r * 2)
    })
    ctx.fillStyle = isVerts ? C.vertex : C.twoSided
    ctx.fill(normal)
    ctx.fillStyle = C.selection
    ctx.fill(selected)
    const h = ui.hover.value
    if (isVerts && h !== null && m.vertices[h]) {
      const p = this.toView(m.vertices[h])
      ctx.strokeStyle = C.hover; ctx.lineWidth = 1.5
      ctx.strokeRect(p.x - 5, p.y - 5, 10, 10)
    }
  }

  private drawThingAt(def: ThingDef, x: number, y: number, angle: number, opts: { alpha: number; selected?: boolean; hovered?: boolean; ghost?: boolean }) {
    const ctx = this.ctx
    const c = this.toView({ x, y })
    const r = Math.max(opts.ghost ? 6 : 3, def.radius * this.scale)
    const color = thingColors[def.category] ?? C.text
    ctx.globalAlpha = opts.alpha
    ctx.fillStyle = color + '1F'
    ctx.fillRect(c.x - r, c.y - r, r * 2, r * 2)
    if ((ui.showTextures.value || opts.ghost) && r > (opts.ghost ? 8 : 11) && def.sprite) {
      const pic = picture('sprite', def.sprite)
      if (pic) {
        const s = Math.min(r * 2 * 0.95 / pic.width, r * 2 * 0.95 / pic.height)
        ctx.imageSmoothingEnabled = false
        ctx.globalAlpha = opts.ghost ? 0.75 : opts.alpha
        ctx.drawImage(pic.canvas, c.x - pic.width * s / 2, c.y - pic.height * s / 2, pic.width * s, pic.height * s)
        ctx.globalAlpha = opts.alpha
      }
    }
    ctx.strokeStyle = opts.ghost ? C.draw : opts.selected ? C.selection : opts.hovered ? C.hover : color
    ctx.lineWidth = opts.selected || opts.ghost ? 2 : 1
    if (opts.ghost) ctx.setLineDash([4, 3])
    ctx.strokeRect(c.x - r, c.y - r, r * 2, r * 2)
    ctx.setLineDash([])
    const a = angle * Math.PI / 180
    ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(c.x + Math.cos(a) * r, c.y - Math.sin(a) * r); ctx.stroke()
    if (opts.selected) { ctx.fillStyle = C.selectionFill; ctx.fillRect(c.x - r, c.y - r, r * 2, r * 2) }
    ctx.globalAlpha = 1
  }

  private drawThings(m: MapData) {
    const isThings = mode.value === 'things', vis = this.visible, sel = selectionSet.value, h = ui.hover.value
    m.things.forEach((t, i) => {
      const def = this.thingDef(t.type)
      const rw = def.radius
      if (t.x + rw < vis.minX || t.x - rw > vis.maxX || t.y + rw < vis.minY || t.y - rw > vis.maxY) return
      this.drawThingAt(def, t.x, t.y, t.angle, { alpha: isThings ? 1 : 0.4, selected: isThings && sel.has(i), hovered: isThings && h === i })
    })
    const ghost = this.dropThingType ?? ui.heldThing.value
    if (ghost !== null) {
      const p = snapped(ui.cursor.value)
      this.drawThingAt(this.thingDef(ghost), p.x, p.y, 90, { alpha: 1, ghost: true })
    }
  }

  private label(text: string, at: Point, color = C.selection) {
    const ctx = this.ctx
    ctx.font = `600 10px ${MONO}`
    const w = ctx.measureText(text).width
    ctx.fillStyle = color
    ctx.fillRect(at.x - w / 2 - 5, at.y - 8, w + 10, 15)
    ctx.fillStyle = C.canvas
    ctx.textBaseline = 'middle'
    ctx.fillText(text, at.x - w / 2, at.y)
  }

  /** The piece being placed, under the pointer: walls solid, open edges dashed, things as dots. */
  private drawPlacement() {
    const f = ui.placement.value
    if (!f) return
    const ctx = this.ctx, o = placementOffset(f, ui.cursor.value)
    const at = (p: { x: number; y: number }) => this.toView({ x: p.x + o.x, y: p.y + o.y })
    ctx.save()
    ctx.strokeStyle = C.draw
    for (const l of f.linedefs) {
      const sides = [l.front, l.back].filter((s): s is number => s !== null && s !== undefined)
      const open = sides.some((s) => f.sidedefs[s]?.sector === -1)
      const solid = sides.length < 2
      ctx.globalAlpha = open && !solid ? 0.55 : 0.95
      ctx.lineWidth = solid ? 2 : 1.25
      ctx.setLineDash(open && !solid ? [4, 3] : [])
      const a = at(f.vertices[l.v1]), b = at(f.vertices[l.v2])
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke()
    }
    ctx.setLineDash([]); ctx.globalAlpha = 1; ctx.fillStyle = C.draw
    for (const t of f.things) { const p = at(t); ctx.beginPath(); ctx.arc(p.x, p.y, 3, 0, Math.PI * 2); ctx.fill() }
    ctx.restore()
  }

  private drawOverlays(m: MapData) {
    const ctx = this.ctx
    this.drawPlacement()
    const d = this.drag
    if (d.kind === 'box') {
      const a = this.toView(d.start), b = this.toView(d.current)
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), w = Math.abs(a.x - b.x), h = Math.abs(a.y - b.y)
      ctx.fillStyle = 'rgba(255,90,31,0.07)'; ctx.fillRect(x, y, w, h)
      ctx.strokeStyle = C.selection; ctx.lineWidth = 1; ctx.setLineDash([4, 3]); ctx.strokeRect(x, y, w, h); ctx.setLineDash([])
    }
    if (d.kind === 'move') {
      const p = this.toView({ x: d.anchor.x + d.delta.x, y: d.anchor.y + d.delta.y })
      this.label(`${Math.round(d.anchor.x + d.delta.x)}, ${Math.round(d.anchor.y + d.delta.y)}`, { x: p.x + 30, y: p.y - 14 })
    }
    // Curve preview (while the CURVE button is hovered).
    if (this.curvePreview.length) {
      ctx.strokeStyle = C.draw; ctx.lineWidth = 2; ctx.setLineDash([5, 3])
      ctx.beginPath()
      for (const pts of this.curvePreview) {
        for (let i = 0; i < pts.length; i += 2) {
          const v = this.toView({ x: pts[i], y: pts[i + 1] })
          i ? ctx.lineTo(v.x, v.y) : ctx.moveTo(v.x, v.y)
        }
      }
      ctx.stroke(); ctx.setLineDash([])
    }
    this.drawTagLinks(m)
    if (ui.drawTool.value) this.drawDrawTool()
    const pending = state.value?.pendingDoorSwitch
    if (pending) {
      ctx.strokeStyle = C.tagged; ctx.lineWidth = 2.5
      ctx.beginPath()
      m.linedefs.forEach((L) => {
        const tagged = [L.front, L.back].some((sd) => { const s = this.sectorOf(m, sd); return s !== undefined && m.sectors[s]?.tag === pending.tag })
        if (!tagged) return
        const a = this.toView(m.vertices[L.v1]), b = this.toView(m.vertices[L.v2])
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y)
      })
      ctx.stroke()
      const h = this.hitAt(ui.cursor.value, 'linedefs')
      if (h !== null) {
        const L = m.linedefs[h]
        const a = this.toView(m.vertices[L.v1]), b = this.toView(m.vertices[L.v2])
        ctx.strokeStyle = C.draw; ctx.lineWidth = 4
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke()
        this.label(`SWITCH · TAG ${pending.tag}`, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 12 })
      }
    }
  }

  private drawTagLinks(m: MapData) {
    const ctx = this.ctx
    const centre = (s: number) => { const b = this.sectorBoxes[s]; return b ? { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 } : null }
    const mid = (l: number) => { const L = m.linedefs[l]; const a = m.vertices[L.v1], b = m.vertices[L.v2]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } }
    const leads: { from: Point; to: Point; tag: number }[] = []
    if (mode.value === 'linedefs') {
      const sectors = this.tagHighlightSectors(m)
      if (!sectors.size) return
      ctx.strokeStyle = C.tagged; ctx.lineWidth = 2.5
      ctx.beginPath()
      m.linedefs.forEach((L) => {
        const touches = [L.front, L.back].some((sd) => { const s = this.sectorOf(m, sd); return s !== undefined && sectors.has(s) })
        if (!touches) return
        const a = this.toView(m.vertices[L.v1]), b = this.toView(m.vertices[L.v2])
        ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y)
      })
      ctx.stroke()
      for (const l of selection.value) {
        const tag = m.linedefs[l]?.tag
        if (!tag) continue
        for (const s of sectors) if (m.sectors[s].tag === tag) { const c = centre(s); if (c) leads.push({ from: mid(l), to: c, tag }) }
      }
    } else if (mode.value === 'sectors') {
      const lines = this.tagHighlightLines(m)
      if (!lines.size) return
      for (const s of selection.value) {
        const tag = m.sectors[s]?.tag
        const c = centre(s)
        if (!tag || !c) continue
        for (const l of lines) if (m.linedefs[l].tag === tag) leads.push({ from: c, to: mid(l), tag })
      }
    }
    if (!leads.length || leads.length > 24) return
    ctx.strokeStyle = C.tagged; ctx.lineWidth = 1.5; ctx.setLineDash([6, 4])
    ctx.beginPath()
    for (const ld of leads) { const a = this.toView(ld.from), b = this.toView(ld.to); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y) }
    ctx.stroke(); ctx.setLineDash([])
    ctx.fillStyle = C.tagged
    for (const ld of leads) { const e = this.toView(ld.to); ctx.beginPath(); ctx.arc(e.x, e.y, 3.5, 0, Math.PI * 2); ctx.fill() }
    const done = new Set<number>()
    for (const ld of leads) {
      if (done.has(ld.tag)) continue
      done.add(ld.tag)
      const a = this.toView(ld.from), b = this.toView(ld.to)
      this.label(`TAG ${ld.tag}`, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 - 6 }, C.tagged)
    }
  }

  private drawDrawTool() {
    const ctx = this.ctx
    const snap = this.drawSnap()
    const cp = this.toView(snap.point)
    const m = mapSignal.value!
    if (snap.linedef !== undefined) {
      const L = m.linedefs[snap.linedef]
      const a = this.toView(m.vertices[L.v1]), b = this.toView(m.vertices[L.v2])
      ctx.strokeStyle = C.hover; ctx.lineWidth = 3
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(cp.x, cp.y - 6); ctx.lineTo(cp.x + 6, cp.y); ctx.lineTo(cp.x, cp.y + 6); ctx.lineTo(cp.x - 6, cp.y); ctx.closePath()
      ctx.fillStyle = C.canvas; ctx.fill(); ctx.strokeStyle = C.draw; ctx.lineWidth = 2; ctx.stroke()
      if (!this.drawPoints.length) this.label(`${Math.round(snap.point.x)}, ${Math.round(snap.point.y)}`, { x: cp.x, y: cp.y + 18 })
    } else if (snap.vertex !== undefined) {
      ctx.strokeStyle = C.draw; ctx.lineWidth = 2
      ctx.beginPath(); ctx.arc(cp.x, cp.y, 7, 0, Math.PI * 2); ctx.stroke()
    }
    ctx.strokeStyle = 'rgba(255,90,31,0.5)'; ctx.lineWidth = 1
    ctx.beginPath(); ctx.moveTo(cp.x - 10, cp.y); ctx.lineTo(cp.x + 10, cp.y); ctx.moveTo(cp.x, cp.y - 10); ctx.lineTo(cp.x, cp.y + 10); ctx.stroke()

    const shape = this.shapePaths()
    const corners = this.shapeCorners()
    if (shape.length && corners) {
      const [a, b] = corners
      ctx.strokeStyle = C.draw; ctx.lineWidth = 2
      ctx.beginPath()
      shape.forEach((path, i) => {
        path.forEach((p, j) => { const v = this.toView(p); j ? ctx.lineTo(v.x, v.y) : ctx.moveTo(v.x, v.y) })
        if (i === 0) ctx.closePath()
      })
      ctx.stroke()
      const size = `${Math.abs(b.x - a.x)} × ${Math.abs(b.y - a.y)}`
      const top = this.toView({ x: (a.x + b.x) / 2, y: Math.max(a.y, b.y) })
      this.label(ui.drawShape.value === 'ellipse' ? `${size} · ${ui.ellipseSides.value} SIDES` : size, { x: top.x, y: top.y - 14 })
    }
    if (this.drawPoints.length) {
      ctx.strokeStyle = C.draw; ctx.lineWidth = 2
      ctx.beginPath()
      this.drawPoints.forEach((p, i) => { const v = this.toView(p); i ? ctx.lineTo(v.x, v.y) : ctx.moveTo(v.x, v.y) })
      ctx.stroke()
      const last = this.toView(this.drawPoints[this.drawPoints.length - 1])
      ctx.setLineDash([5, 4]); ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(cp.x, cp.y); ctx.stroke(); ctx.setLineDash([])
      ctx.fillStyle = C.draw
      this.drawPoints.forEach((p, i) => { const v = this.toView(p); const r = i === 0 ? 4.5 : 3; ctx.fillRect(v.x - r, v.y - r, r * 2, r * 2) })
      const len = dist(this.drawPoints[this.drawPoints.length - 1], snap.point)
      this.label(`${Math.round(len)}`, { x: (last.x + cp.x) / 2, y: (last.y + cp.y) / 2 - 10 })
    }
  }

  private drawCameraMark() {
    const ctx = this.ctx
    const mk = cameraMark.value
    const c = this.toView(mk)
    if (c.x < -200 || c.y < -200 || c.x > this.w + 200 || c.y > this.h + 200) return
    const a = -mk.yaw * Math.PI / 180   // screen y is down
    const active = this.drag.kind === 'camera' || this.drag.kind === 'cameraAim'
    const reach = Math.max(70, Math.min(220, 256 * this.scale))
    const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, reach)
    g.addColorStop(0, `rgba(255,90,31,${active ? 0.32 : 0.22})`); g.addColorStop(1, 'rgba(255,90,31,0)')
    ctx.fillStyle = g
    ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.arc(c.x, c.y, reach, a - Math.PI / 4, a + Math.PI / 4); ctx.closePath(); ctx.fill()
    ctx.strokeStyle = 'rgba(255,90,31,0.45)'; ctx.lineWidth = 1
    ctx.beginPath()
    for (const e of [a - Math.PI / 4, a + Math.PI / 4]) { ctx.moveTo(c.x, c.y); ctx.lineTo(c.x + Math.cos(e) * reach * 0.6, c.y + Math.sin(e) * reach * 0.6) }
    ctx.stroke()
    const tip = this.cameraTip()
    ctx.strokeStyle = C.selection; ctx.lineWidth = 2
    ctx.beginPath(); ctx.moveTo(c.x, c.y); ctx.lineTo(tip.x, tip.y); ctx.stroke()
    ctx.fillStyle = C.canvas; ctx.lineWidth = 1.5
    ctx.beginPath(); ctx.arc(tip.x, tip.y, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke()
    ctx.fillStyle = C.selection
    ctx.beginPath(); ctx.arc(c.x, c.y, 8, 0, Math.PI * 2); ctx.fill()
    ctx.strokeStyle = C.canvas; ctx.lineWidth = 2
    ctx.beginPath(); ctx.arc(c.x, c.y, 5, 0, Math.PI * 2); ctx.stroke()
    this.label(ui.camera3D.value ? '3D CAMERA' : '3D START', { x: c.x, y: c.y + 20 })
  }

  private cameraTip(): Point {
    const mk = cameraMark.value, c = this.toView(mk), a = mk.yaw * Math.PI / 180
    return { x: c.x + Math.cos(a) * 34, y: c.y - Math.sin(a) * 34 }
  }

  private cameraHit(p: Point): 'body' | 'aim' | null {
    const c = this.toView(cameraMark.value), tip = this.cameraTip()
    if (dist(p, tip) <= 7) return 'aim'
    if (dist(p, c) > 11) return null
    if (mode.value === 'things' && this.hitAt(this.toWorld(p)) !== null) return null
    return 'body'
  }

  // MARK: Hit testing and snapping (geometry queries go to the core)

  private hitAt(w: Point, m = mode.value): number | null {
    try { return core().call('sel.hit', { x: w.x, y: w.y, radius: this.pickRadius, mode: m }).result } catch { return null }
  }

  private nearestVertex(w: Point, within: number): number | null {
    const m = mapSignal.value
    if (!m) return null
    let best: number | null = null, bd = within
    m.vertices.forEach((v, i) => { const d = dist(v, w); if (d <= bd) { bd = d; best = i } })
    return best
  }

  /** BSP-1: MapCanvasView.drawSnap — vertex, the path's first point, a line, then the grid. */
  private drawSnap(): DrawSnap {
    const w = ui.cursor.value
    const m = mapSignal.value!
    const v = this.nearestVertex(w, this.pickRadius)
    if (v !== null) return { point: { ...m.vertices[v] }, vertex: v }
    const first = this.drawPoints[0]
    if (first && dist(first, w) <= this.pickRadius) return { point: first }
    if (this.altDown) return { point: { x: Math.round(w.x), y: Math.round(w.y) } }
    try {
      const hit = core().call('edit.snapToLine', { x: w.x, y: w.y, radius: this.pickRadius }).result
      if (hit) {
        const p = core().call('edit.linePoint', { line: hit.line, x: w.x, y: w.y, grid: ui.snap.value ? ui.gridSize.value : undefined }).result
        return { point: p, linedef: hit.line }
      }
    } catch { /* fall through to grid */ }
    return { point: snapped(w) }
  }

  private shapeCorners(): [Point, Point] | null {
    const a = this.shapeStart
    if (!a) return null
    let b = this.drawSnap().point
    if (this.shiftDown) {
      const size = Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y))
      b = { x: a.x + (b.x >= a.x ? size : -size), y: a.y + (b.y >= a.y ? size : -size) }
    }
    return [a, b]
  }

  private shapePaths(): Point[][] {
    const c = this.shapeCorners()
    if (!c) return []
    const [a, b] = c
    if (a.x === b.x || a.y === b.y) return []
    const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y)
    const rect = [{ x: x0, y: y0 }, { x: x0, y: y1 }, { x: x1, y: y1 }, { x: x1, y: y0 }]
    switch (ui.drawShape.value) {
      case 'rectangle': return [rect]
      case 'ellipse': {
        const n = ui.ellipseSides.value, rx = (x1 - x0) / 2, ry = (y1 - y0) / 2, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2
        return [Array.from({ length: n }, (_, i) => { const t = -i / n * Math.PI * 2 + Math.PI / 2; return { x: Math.round(cx + rx * Math.cos(t)), y: Math.round(cy + ry * Math.sin(t)) } })]
      }
      case 'grid': {
        const paths = [rect]
        for (let i = 1; i < ui.gridCols.value; i++) { const x = Math.round(x0 + (x1 - x0) * i / ui.gridCols.value); paths.push([{ x, y: y0 }, { x, y: y1 }]) }
        for (let j = 1; j < ui.gridRows.value; j++) { const y = Math.round(y0 + (y1 - y0) * j / ui.gridRows.value); paths.push([{ x: x0, y }, { x: x1, y }]) }
        return paths
      }
      default: return []
    }
  }

  private commitShape() {
    const c = this.shapeCorners()
    this.shapeStart = null; this.shapeDragged = false
    this.invalidate()
    if (!c) return
    const [a, b] = c
    if (a.x === b.x || a.y === b.y) return
    const shape = ui.drawShape.value
    if (shape === 'lines') return
    run('edit.shape', { shape, a, b, sides: ui.ellipseSides.value, cols: ui.gridCols.value, rows: ui.gridRows.value })
  }

  private commitDraw(closed: boolean) {
    const pts = this.drawPoints
    this.drawPoints = []
    this.invalidate()
    if (pts.length >= 2) run('edit.draw', { points: pts, closed })
  }

  /** BSP-1: MapCanvasView.handleDrawClick */
  private drawClick(double: boolean) {
    const p = this.drawSnap().point
    const first = this.drawPoints[0], last = this.drawPoints[this.drawPoints.length - 1]
    if (first && p.x === first.x && p.y === first.y && this.drawPoints.length >= 3) { this.commitDraw(true); return }
    if (last && p.x === last.x && p.y === last.y) { if (double && this.drawPoints.length >= 2) this.commitDraw(false); return }
    this.drawPoints.push(p)
    if (this.drawPoints.length >= 2) {
      // Ending on existing geometry (not the start) finishes an open path, e.g. to split a room.
      const m = mapSignal.value!
      const onVertex = m.vertices.some((v) => v.x === p.x && v.y === p.y)
      const onLine = !onVertex && m.linedefs.some((L) => segDist(p, m.vertices[L.v1], m.vertices[L.v2]) < 0.5)
      if (onVertex || onLine) { this.commitDraw(false); return }
    }
    this.invalidate()
  }

  private anchorFor(h: number): Point | null {
    const m = mapSignal.value!
    switch (mode.value) {
      case 'vertices': return m.vertices[h] ?? null
      case 'things': return m.things[h] ?? null
      case 'linedefs': { const L = m.linedefs[h]; return L ? m.vertices[L.v1] : null }
      case 'sectors': {
        const L = m.linedefs.find((L) => this.sectorOf(m, L.front) === h || this.sectorOf(m, L.back) === h)
        return L ? m.vertices[L.v1] : null
      }
    }
  }

  // MARK: Input

  private local(e: { clientX: number; clientY: number }): Point {
    const r = this.canvas.getBoundingClientRect()
    return { x: e.clientX - r.left, y: e.clientY - r.top }
  }

  private bindEvents() {
    const c = this.canvas
    const on = <K extends keyof HTMLElementEventMap>(t: K, f: (e: HTMLElementEventMap[K]) => void, o?: AddEventListenerOptions) => {
      c.addEventListener(t, f as EventListener, o)
      this.disposers.push(() => c.removeEventListener(t, f as EventListener))
    }
    const onWin = <K extends keyof WindowEventMap>(t: K, f: (e: WindowEventMap[K]) => void) => {
      window.addEventListener(t, f as EventListener)
      this.disposers.push(() => window.removeEventListener(t, f as EventListener))
    }
    on('pointerdown', (e) => this.pointerDown(e))
    on('pointermove', (e) => this.pointerMove(e))
    on('pointerup', (e) => this.pointerUp(e))
    on('pointerleave', () => { ui.hover.value = null })
    on('dblclick', (e) => this.doubleClick(e))
    on('contextmenu', (e) => { e.preventDefault(); this.contextMenu(e) })
    on('wheel', (e) => this.wheel(e), { passive: false })
    on('dragover', (e) => this.dragOver(e))
    on('dragleave', () => { this.dropThingType = null; this.invalidate() })
    on('drop', (e) => this.drop(e))
    onWin('keydown', (e) => this.modifiers(e))
    onWin('keyup', (e) => { this.modifiers(e); if (e.key === ' ') { this.spaceDown = false; c.style.cursor = '' } })
    onWin('blur', () => { this.spaceDown = this.altDown = this.shiftDown = false })
  }

  private modifiers(e: KeyboardEvent) {
    const changed = this.altDown !== e.altKey || this.shiftDown !== e.shiftKey
    this.altDown = e.altKey; this.shiftDown = e.shiftKey
    if (changed && ui.drawTool.value) this.invalidate()
  }

  /** Keys the canvas handles before the action table (BSP-1: MapCanvasView.keyDown). */
  handleKey(e: KeyboardEvent): boolean {
    if (e.key === ' ') { this.spaceDown = true; this.canvas.style.cursor = 'grab'; return true }
    if (e.key === 'Escape') {
      if (ui.placement.value) cancelPlacement()
      else if (ui.heldThing.value !== null) ui.heldThing.value = null
      else if (state.value?.pendingDoorSwitch) run('door.cancelSwitch', {})
      else if (this.drawPoints.length) this.drawPoints = []
      else if (this.shapeStart) this.shapeStart = null
      else if (ui.drawTool.value) ui.drawTool.value = false
      else if (this.drag.kind === 'move') this.drag = { kind: 'none' }
      else run('sel.none', {})
      this.invalidate()
      return true
    }
    if (ui.placement.value && !e.metaKey && !e.ctrlKey && !e.altKey) {
      const k = e.key.toLowerCase()
      if (k === 'r') { rotatePlacement(); return true }
      if (k === 'm') { mirrorPlacement(); return true }
    }
    if (e.key === 'Enter' && ui.drawTool.value && this.drawPoints.length >= 2) { this.commitDraw(false); return true }
    if ((e.key === 'Backspace' || e.key === 'Delete') && ui.drawTool.value && this.drawPoints.length) {
      this.drawPoints.pop(); this.invalidate(); return true
    }
    if (e.key === 'Tab' && ui.drawTool.value) { this.drawPoints = []; this.shapeStart = null }
    if ((e.key === '=' || e.key === '+') && !e.metaKey && !e.ctrlKey) { this.zoomBy(1.4, { x: this.w / 2, y: this.h / 2 }); return true }
    if (e.key === '-' && !e.metaKey && !e.ctrlKey) { this.zoomBy(1 / 1.4, { x: this.w / 2, y: this.h / 2 }); return true }
    return false
  }

  private pointerDown(e: PointerEvent) {
    this.canvas.focus()
    const p = this.local(e), w = this.toWorld(p)
    ui.cursor.value = w   // a tap (touch, pen) arrives without a preceding move
    if (e.button === 1 || (e.button === 0 && this.spaceDown)) { this.drag = { kind: 'pan', last: p }; this.canvas.setPointerCapture(e.pointerId); return }
    if (e.button !== 0) return
    this.canvas.setPointerCapture(e.pointerId)
    if (state.value?.pendingDoorSwitch) {
      const l = this.hitAt(w, 'linedefs')
      if (l !== null) run('door.linkSwitch', { line: l })
      else flash("Click a line to make it the door's switch · Esc to skip")
      return
    }
    if (ui.placement.value) { commitPlacement(w, e.altKey); return }   // Alt-click keeps placing
    const held = ui.heldThing.value
    if (held !== null) {
      insertThing(w, held)
      if (!e.altKey) ui.heldThing.value = null   // Alt-click keeps placing
      return
    }
    if (ui.drawTool.value) {
      if (ui.drawShape.value !== 'lines') {
        if (!this.shapeStart) { this.shapeStart = this.drawSnap().point; this.shapeDragged = false }
        else this.commitShape()
      } else this.drawClick(e.detail >= 2)
      this.invalidate()
      return
    }
    const cam = this.cameraHit(p)
    if (cam) {
      const mk = cameraMark.value
      ui.camera3D.value = { ...mk }
      this.drag = cam === 'body' ? { kind: 'camera', grab: { x: w.x - mk.x, y: w.y - mk.y } } : { kind: 'cameraAim' }
      return
    }
    if (e.detail >= 2) return
    this.drag = { kind: 'pending', start: p, hit: this.hitAt(w), additive: e.shiftKey || e.metaKey || e.ctrlKey }
  }

  private pointerMove(e: PointerEvent) {
    const p = this.local(e), w = this.toWorld(p)
    ui.cursor.value = w
    this.altDown = e.altKey; this.shiftDown = e.shiftKey
    const d = this.drag
    if (ui.drawTool.value && this.shapeStart && (e.buttons & 1)) this.shapeDragged = true
    switch (d.kind) {
      case 'pan':
        this.cx -= (p.x - d.last.x) / this.scale; this.cy += (p.y - d.last.y) / this.scale
        this.drag = { kind: 'pan', last: p }
        break
      case 'pending': {
        if (dist(p, d.start) <= 3) break
        const sw = this.toWorld(d.start)
        if (d.hit !== null) {
          if (!selectionSet.value.has(d.hit)) run('sel.set', { items: d.additive ? [...selection.value, d.hit] : [d.hit] })
          const anchor = this.anchorFor(d.hit) ?? snapped(sw)
          this.drag = { kind: 'move', anchor, grab: sw, delta: { x: 0, y: 0 } }
          this.pointerMove(e)
          return
        }
        if (!d.additive) run('sel.none', {})
        this.drag = { kind: 'box', start: sw, current: w, additive: d.additive }
        break
      }
      case 'box': this.drag = { ...d, current: w }; break
      case 'move': {
        const raw = { x: d.anchor.x + w.x - d.grab.x, y: d.anchor.y + w.y - d.grab.y }
        const target = e.altKey ? { x: Math.round(raw.x), y: Math.round(raw.y) } : snapped(raw)
        this.drag = { ...d, delta: { x: target.x - d.anchor.x, y: target.y - d.anchor.y } }
        break
      }
      case 'camera': {
        const raw = { x: w.x - d.grab.x, y: w.y - d.grab.y }
        const pos = e.altKey ? { x: Math.round(raw.x), y: Math.round(raw.y) } : snapped(raw)
        ui.camera3D.value = { ...pos, yaw: cameraMark.value.yaw }
        break
      }
      case 'cameraAim': {
        const c = cameraMark.value
        if (dist(w, c) <= 1) break
        let yaw = Math.atan2(w.y - c.y, w.x - c.x) * 180 / Math.PI
        if (yaw < 0) yaw += 360
        if (!e.altKey) yaw = (Math.round(yaw / 45) * 45) % 360
        ui.camera3D.value = { x: c.x, y: c.y, yaw }
        break
      }
      case 'none': {
        const placing = ui.drawTool.value || ui.heldThing.value !== null || !!ui.placement.value
        if (ui.placement.value) this.invalidate()
        const h = placing ? null : this.hitAt(w)
        if (h !== ui.hover.value) ui.hover.value = h
        this.canvas.style.cursor = placing ? 'crosshair' : this.spaceDown ? 'grab' : this.cameraHit(p) ? 'grab' : ''
      }
    }
    this.invalidate()
  }

  private pointerUp(e: PointerEvent) {
    if (this.canvas.hasPointerCapture(e.pointerId)) this.canvas.releasePointerCapture(e.pointerId)
    if (ui.drawTool.value && this.shapeStart && this.shapeDragged) { this.commitShape(); return }
    const d = this.drag
    this.drag = { kind: 'none' }
    switch (d.kind) {
      case 'pending':
        if (d.hit !== null) {
          const sel = selection.value
          if (d.additive) run('sel.set', { items: sel.includes(d.hit) ? sel.filter((x) => x !== d.hit) : [...sel, d.hit] })
          else run('sel.set', { items: [d.hit] })
        } else if (!d.additive) run('sel.none', {})
        break
      case 'box': {
        const r = { minX: Math.min(d.start.x, d.current.x), minY: Math.min(d.start.y, d.current.y), maxX: Math.max(d.start.x, d.current.x), maxY: Math.max(d.start.y, d.current.y) }
        const picked = core().call('sel.box', r).result
        run('sel.set', { items: d.additive ? [...selection.value, ...picked] : picked })
        break
      }
      case 'move':
        if (d.delta.x || d.delta.y) run('edit.move', { dx: d.delta.x, dy: d.delta.y })
        break
    }
    this.invalidate()
  }

  private doubleClick(e: MouseEvent) {
    if (ui.drawTool.value) return
    const p = this.local(e), w = this.toWorld(p)
    if (this.cameraHit(p)) { open3D(); return }
    if (mode.value === 'things' && this.hitAt(w) === null) insertThing(w)
  }

  private wheel(e: WheelEvent) {
    e.preventDefault()
    const p = this.local(e)
    // Trackpads send pixel deltas (pan; pinch arrives as ctrl+wheel); mice send big line steps (zoom).
    const isMouse = e.deltaMode !== 0 || (e.deltaX === 0 && Math.abs(e.deltaY) >= 50 && Number.isInteger(e.deltaY))
    if (e.ctrlKey || e.metaKey || isMouse) {
      const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY
      this.zoomBy(isMouse && !e.ctrlKey ? (dy < 0 ? 1.18 : 1 / 1.18) : Math.pow(1.01, -dy), p)
    } else {
      this.cx += e.deltaX / this.scale; this.cy -= e.deltaY / this.scale
      this.invalidate()
    }
    ui.cursor.value = this.toWorld(p)
  }

  // Thing palette drag and drop: the palette sets "application/x-bsp1-thing" to the type number.
  private dragOver(e: DragEvent) {
    if (!e.dataTransfer?.types.includes('application/x-bsp1-thing')) return
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
    ui.cursor.value = this.toWorld(this.local(e))
    this.dropThingType = ui.lastThingType.value
    ui.heldThing.value = null
    ui.placement.value = null
    this.invalidate()
  }

  private drop(e: DragEvent) {
    const t = Number(e.dataTransfer?.getData('application/x-bsp1-thing'))
    this.dropThingType = null
    if (!t) return
    e.preventDefault()
    ui.lastThingType.value = t
    insertThing(this.toWorld(this.local(e)), t)
  }

  private contextMenu(e: MouseEvent) {
    if (ui.drawTool.value && this.drawPoints.length) { this.commitDraw(false); return }
    const w = this.toWorld(this.local(e))
    const h = this.hitAt(w)
    if (h !== null && !selectionSet.value.has(h)) run('sel.set', { items: [h] })
    const hasSel = selection.value.length > 0
    const items: MenuEntry[] = []
    const item = (title: string, f: () => void) => items.push({ title, run: f })
    const sep = () => items.push({ separator: true })
    switch (mode.value) {
      case 'things':
        item('Insert Thing Here', () => insertThing(w))
        if (hasSel) {
          item('Duplicate', () => run('thing.duplicate', { offset: ui.gridSize.value }))
          item('Rotate 45° CCW', () => run('thing.rotate', { delta: 45 }))
          item('Rotate 45° CW', () => run('thing.rotate', { delta: -45 }))
        }
        break
      case 'linedefs':
        if (hasSel) {
          item('Insert Door…', () => (ui.dialog.value = 'door'))
          item('Flip Linedefs', () => run('edit.flip', {}))
          item('Split in Half', () => run('edit.split', {}))
        }
        item('Split Nearest Line Here', () => run('edit.splitAt', { x: w.x, y: w.y, radius: this.pickRadius * 2 }))
        break
      case 'sectors':
        if (hasSel) {
          item('Make Door…', () => (ui.dialog.value = 'door'))
          if (selection.value.length >= 2) {
            item('Join Sectors', () => run('sector.join', { merge: false }))
            item('Merge Sectors', () => run('sector.join', { merge: true }))
          }
          item('Raise Floor 8', () => run('sector.heights', { floor: 8, ceiling: 0 }))
          item('Lower Floor 8', () => run('sector.heights', { floor: -8, ceiling: 0 }))
          item('Raise Ceiling 8', () => run('sector.heights', { floor: 0, ceiling: 8 }))
          item('Lower Ceiling 8', () => run('sector.heights', { floor: 0, ceiling: -8 }))
          item('Brighter', () => run('sector.light', { delta: 16 }))
          item('Darker', () => run('sector.light', { delta: -16 }))
        }
        item('Draw New Sector', () => (ui.drawTool.value = true))
        break
      case 'vertices':
        item('Split Nearest Line Here', () => run('edit.splitAt', { x: w.x, y: w.y, radius: this.pickRadius * 2 }))
    }
    sep()
    if (hasSel) { item('Cut', () => copySelection(true)); item('Copy', () => copySelection()) }
    if (ui.clipboard.value) item('Paste Here', () => paste(w))
    if (hasSel) { sep(); item('Zoom to Selection', focusSelection); item('Save as Prefab…', () => { if (selectionAsPrefab()) ui.dialog.value = 'savePrefab' }); item('Delete', () => run('edit.delete', {})) }
    sep()
    item('Open 3D View Here', () => open3D(w))
    item('Move 3D Camera Here', () => { ui.camera3D.value = { ...snapped(w), yaw: cameraMark.value.yaw } })
    item('Play-test from Here', () => { ui.camera3D.value = { ...snapped(w), yaw: cameraMark.value.yaw }; void playTest(true) })
    const m = mapSignal.value
    if (mode.value === 'things' && selection.value.length === 1 && m?.things[selection.value[0]]) {
      const t = m.things[selection.value[0]]
      item('Open 3D View from This Thing', () => open3D(t, t.angle))
    }
    contextMenu.value = { x: e.clientX, y: e.clientY, items }
  }
}

function include(r: Rect, p: Point) {
  r.minX = Math.min(r.minX, p.x); r.minY = Math.min(r.minY, p.y)
  r.maxX = Math.max(r.maxX, p.x); r.maxY = Math.max(r.maxY, p.y)
}
function intersects(a: Rect, b: Rect) { return !(a.minX > b.maxX || a.maxX < b.minX || a.minY > b.maxY || a.maxY < b.minY) }
function segDist(p: Point, a: Point, b: Point) {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy)
}

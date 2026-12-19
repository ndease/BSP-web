// The 3D preview (BSP-1: Viewport3D/Viewport3DView.swift). WASD to move, drag to look,
// G walk/fly, N collisions, click to select surfaces, T to texture them, X to auto-align.

import { useEffect, useRef } from 'preact/hooks'
import { effect } from '@preact/signals'
import { core, run, state, map, catalog, flash, onResourcesChanged } from '../core/core'
import type { SurfaceRef } from '../core/types'
import { ui, mode } from '../editor/store'
import { Renderer3D, forward, type Camera } from './renderer'

const EYE = 41

function surfaceID(s: SurfaceRef, sectorCount: number): number {
  if (s.kind === 'floor') return 1 + s.sector! * 2
  if (s.kind === 'ceiling') return 2 + s.sector! * 2
  const p = s.part === 'upper' ? 0 : s.part === 'middle' ? 1 : 2
  return 1 + sectorCount * 2 + s.line! * 6 + (s.front ? 0 : 3) + p
}

export function View3D() {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const hudRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current!
    let renderer: Renderer3D
    try { renderer = new Renderer3D(canvas) } catch (e) { flash(String(e), true); ui.show3D.value = false; return }
    const mark = ui.camera3D.value ?? { x: 0, y: 0, yaw: 90 }
    const cam: Camera = { x: mark.x, y: mark.y, z: EYE, yaw: mark.yaw, pitch: 0, fov: 74 }
    let walk = true
    let feet = 0
    const keys = new Set<string>()
    let raf = 0, last = performance.now(), start = last
    let builtRev = -1
    let sectorCount = 0

    const loadRes = () => renderer.loadResources(catalog.value?.palette ?? [])
    loadRes()
    const offRes = onResourcesChanged(() => { loadRes(); builtRev = -1 })

    const rebuild = () => {
      const s = state.value
      if (!s || s.rev === builtRev) return
      builtRev = s.rev
      renderer.buildScene()
      updateSelection()
    }

    const updateSelection = () => {
      sectorCount = map.value?.sectors.length ?? 0
      renderer.setSelectedSurfaces(ui.surfaces3D.value.map((s) => surfaceID(s, sectorCount)), renderer.surfaceCount)
    }
    const offState = effect(() => { void state.value; rebuild() })
    const offSel = effect(() => { void ui.surfaces3D.value; updateSelection() })

    // Start on the floor.
    const settle = () => {
      const r = core().call('scene.walk', { x: cam.x, y: cam.y, dx: 0, dy: 0, feet, collide: false }).result
      if (r.floor !== undefined) { feet = r.floor; cam.z = feet + EYE }
    }
    settle()

    const ray = (px: number, py: number) => {
      const w = canvas.clientWidth, h = canvas.clientHeight
      const t = Math.tan(cam.fov * Math.PI / 360)
      const nx = (px / w * 2 - 1) * t * (w / h), ny = (1 - py / h * 2) * t
      const f = forward(cam)
      const yr = cam.yaw * Math.PI / 180
      const r = [Math.sin(yr), -Math.cos(yr), 0]
      const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]]
      return { ox: cam.x, oy: cam.y, oz: cam.z, dx: f[0] + r[0] * nx + u[0] * ny, dy: f[1] + r[1] * nx + u[1] * ny, dz: f[2] + r[2] * nx + u[2] * ny }
    }
    const pick = (px: number, py: number) => { try { return core().call('scene.pick', ray(px, py)).result } catch { return null } }

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000)
      last = now
      const speed = (keys.has('shift') ? 640 : 320) * dt
      const f = forward(cam)
      const yr = cam.yaw * Math.PI / 180
      let mx = 0, my = 0, mz = 0
      const fwd = walk ? [Math.cos(yr), Math.sin(yr), 0] : f
      const right = [Math.sin(yr), -Math.cos(yr)]
      if (keys.has('w') || keys.has('arrowup')) { mx += fwd[0]; my += fwd[1]; mz += fwd[2] }
      if (keys.has('s') || keys.has('arrowdown')) { mx -= fwd[0]; my -= fwd[1]; mz -= fwd[2] }
      if (keys.has('d')) { mx += right[0]; my += right[1] }
      if (keys.has('a')) { mx -= right[0]; my -= right[1] }
      if (keys.has('arrowleft')) cam.yaw += 120 * dt
      if (keys.has('arrowright')) cam.yaw -= 120 * dt
      if (!walk && (keys.has('e') || keys.has(' '))) mz += 1
      if (!walk && (keys.has('q') || keys.has('c'))) mz -= 1
      const len = Math.hypot(mx, my, mz)
      if (len > 0) {
        mx *= speed / len; my *= speed / len; mz *= speed / len
        if (walk) {
          const r = core().call('scene.walk', { x: cam.x, y: cam.y, dx: mx, dy: my, feet, collide: ui.collisions3D.value }).result
          cam.x = r.x; cam.y = r.y
          if (r.floor !== undefined) feet = r.floor
        } else { cam.x += mx; cam.y += my; cam.z += mz }
      }
      if (walk) cam.z += (feet + EYE - cam.z) * Math.min(1, dt * 14)
      const tic = Math.floor((now - start) / (1000 / 35))
      renderer.render(cam, tic)
      if (hudRef.current) {
        hudRef.current.textContent = `${walk ? 'WALK' : 'FLY'} · ${ui.collisions3D.value ? 'CLIP' : 'NOCLIP'} · ${Math.round(cam.x)}, ${Math.round(cam.y)}, ${Math.round(cam.z)} · ${Math.round(((cam.yaw % 360) + 360) % 360)}°`
      }
      ui.camera3D.value = { x: cam.x, y: cam.y, yaw: ((cam.yaw % 360) + 360) % 360 }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)

    let dragging = false, moved = false
    const down = (e: PointerEvent) => { dragging = true; moved = false; canvas.setPointerCapture(e.pointerId); canvas.focus() }
    const move = (e: PointerEvent) => {
      if (dragging && (e.movementX || e.movementY)) {
        moved = true
        cam.yaw -= e.movementX * 0.25
        cam.pitch = Math.max(-89, Math.min(89, cam.pitch - e.movementY * 0.25))
      } else if (!dragging) {
        const h = pick(e.offsetX, e.offsetY)
        renderer.hover = h ? surfaceID(h.surface, sectorCount) : 0
      }
    }
    const up = (e: PointerEvent) => {
      dragging = false
      if (moved) return
      const h = pick(e.offsetX, e.offsetY)
      if (!h) { if (!e.shiftKey) { ui.surfaces3D.value = []; syncEditorSelection([]) } return }
      if (e.altKey) {
        const name = core().call('surface.texture', h.surface).result
        if (name) { ui.lastTexture.value = { name, flat: h.surface.kind !== 'wall' }; flash(`Brush: ${name}`) }
        return
      }
      const id = surfaceID(h.surface, sectorCount)
      const cur = ui.surfaces3D.value
      const has = cur.some((s) => surfaceID(s, sectorCount) === id)
      ui.surfaces3D.value = e.shiftKey ? (has ? cur.filter((s) => surfaceID(s, sectorCount) !== id) : [...cur, h.surface]) : [h.surface]
      syncEditorSelection(ui.surfaces3D.value)
    }
    const kd = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input, textarea, select, .dialog')) return
      const k = e.key.toLowerCase()
      if (e.metaKey || e.ctrlKey) return
      if (k === 'escape' || k === '`') { ui.show3D.value = false; e.preventDefault(); e.stopImmediatePropagation(); return }
      if (k === 'g') { walk = !walk; if (walk) settle(); flash(walk ? 'Walk' : 'Fly') }
      else if (k === 'n') { ui.collisions3D.value = !ui.collisions3D.value; flash(ui.collisions3D.value ? 'Collisions on' : 'Collisions off') }
      else if (k === 'f' && e.shiftKey) { renderer.fullbright = !renderer.fullbright }
      else if (k === 't') { openTexturePicker() }
      else if (k === 'x') { const s = ui.surfaces3D.value[0]; if (s) run('surface.align', s) }
      else if (k === 'v' && ui.lastTexture.value) { paintSelection(ui.lastTexture.value.name) }
      else keys.add(k)
      e.stopImmediatePropagation()
      e.preventDefault()
    }
    const ku = (e: KeyboardEvent) => keys.delete(e.key.toLowerCase())
    const blur = () => keys.clear()
    canvas.addEventListener('pointerdown', down)
    canvas.addEventListener('pointermove', move)
    canvas.addEventListener('pointerup', up)
    window.addEventListener('keydown', kd, true)
    window.addEventListener('keyup', ku, true)
    window.addEventListener('blur', blur)
    canvas.focus()
    return () => {
      cancelAnimationFrame(raf)
      offRes(); offState(); offSel()
      window.removeEventListener('keydown', kd, true)
      window.removeEventListener('keyup', ku, true)
      window.removeEventListener('blur', blur)
      renderer.dispose()
    }
  }, [])

  return (
    <div class="view3d">
      <canvas ref={canvasRef} tabIndex={0} />
      <div class="hud" ref={hudRef} />
      <div class="hud-help">WASD move · drag look · G walk/fly · N collisions · click select · T texture · ⌥-click sample · V apply · X align · ` exit</div>
    </div>
  )
}

/** Mirrors a 3D pick in the editor's selection so the sidebar inspector edits it: floors and
 *  ceilings select their sectors (heights, light, flats…), walls select their lines. With a mix,
 *  the kind of the last surface picked wins. */
function syncEditorSelection(surfaces: SurfaceRef[]) {
  const last = surfaces[surfaces.length - 1]
  if (!last) { run('sel.none', {}); return }
  const walls = last.kind === 'wall'
  const items = [...new Set(surfaces.filter((s) => (s.kind === 'wall') === walls).map((s) => (walls ? s.line : s.sector)))]
    .filter((i): i is number => i !== undefined)
  const want = walls ? 'linedefs' : 'sectors'
  if (mode.value !== want) run('sel.mode', { mode: want })
  run('sel.set', { items })
}

function paintSelection(name: string) {
  const surfaces = ui.surfaces3D.value
  if (!surfaces.length) { flash('Click a surface first'); return }
  run('surface.setTexture', { surfaces, name })
}

function openTexturePicker() {
  const surfaces = ui.surfaces3D.value
  if (!surfaces.length) { flash('Click a surface first'); return }
  ui.pickerTarget.value = (name) => { ui.lastTexture.value = { name, flat: surfaces[0].kind !== 'wall' }; paintSelection(name) }
  ui.dialog.value = surfaces[0].kind === 'wall' ? 'texture' : 'flat'
}

// End-to-end tests of the Swift core compiled to WebAssembly (web/public/bsp-core.wasm).
// Run `npm run build:core` first. Tests needing an IWAD use $BSP_TEST_IWAD (or
// ~/Documents/DOOM/DOOM2.WAD) and are skipped when it isn't there.

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { WasmCore } from '../src/core/wasm.ts'
import { COMMAND_NAMES } from '../src/core/commands.ts'

const wasmPath = new URL('../public/bsp-core.wasm', import.meta.url)
const module = await WebAssembly.compile(readFileSync(wasmPath))
const iwadPath = process.env.BSP_TEST_IWAD ?? join(homedir(), 'Documents/DOOM/DOOM2.WAD')
const haveIWAD = existsSync(iwadPath)

test('Swift and TypeScript list the same commands', async () => {
  const core = await WasmCore.instantiate(module)
  const swift = core.call('meta.commands', {}).result
  assert.deepEqual([...swift].sort(), [...COMMAND_NAMES].sort())
})

test('a new session has a starter room and undoable edits', async () => {
  const core = await WasmCore.instantiate(module)
  const r = core.call('session.state', {})
  assert.equal(r.map?.sectors.length, 1)
  assert.equal(r.map?.linedefs.length, 4)
  assert.equal(r.map?.loops?.[0].length, 1)

  core.call('sel.mode', { mode: 'sectors' })
  core.call('sel.set', { items: [0] })
  const e = core.call('edit.props', { kind: 'sector', indices: [0], patch: { floorHeight: { add: 24 }, light: 999 } })
  assert.equal(e.map?.sectors[0].floorHeight, 24)
  assert.equal(e.map?.sectors[0].light, 255)
  assert.equal(e.state.canUndo, true)

  const u = core.call('edit.undo', {})
  assert.equal(u.map?.sectors[0].floorHeight, 0)
  // No map in the reply when it didn't change.
  assert.equal(core.call('session.state', {}).map, undefined)
})

test('drawing a rectangle inside the room makes an inner sector', async () => {
  const core = await WasmCore.instantiate(module)
  const r = core.call('edit.shape', { shape: 'rectangle', a: { x: -64, y: -64 }, b: { x: 64, y: 64 } })
  assert.equal(r.map?.sectors.length, 2)
  assert.equal(r.map?.linedefs.length, 8)
  assert.match(r.state.undoLabel ?? '', /Rectangle/)
})

test('play.prepare builds a test PWAD for Freedoom and warps to the map', async () => {
  const core = await WasmCore.instantiate(module)
  const name = core.call('session.state', {}).state.mapName
  const r = core.call('play.prepare', {})
  const plan = r.result.plan!
  assert.equal(plan.iwad, 'freedoom2')
  assert.equal(plan.map, name)
  assert.deepEqual(plan.args, ['-skill', '4', '-warp', String(Number(name.slice(3)))])
  const wad = r.blobs[plan.data.blob]
  assert.equal(new TextDecoder().decode(wad.slice(0, 4)), 'PWAD')

  // From the camera: player 1 moves in the test copy only.
  const before = core.call('map.get', {}).map!.things.find((t) => t.type === 1)
  core.call('play.prepare', { camera: { x: 16, y: 16, yaw: 180 } })
  const after = core.call('map.get', {}).map!.things.find((t) => t.type === 1)
  assert.deepEqual(after, before)
  assert.throws(() => core.call('play.prepare', { camera: { x: 99999, y: 0, yaw: 0 } }), /outside the map/)

  // Freedoom: Phase 2 only plays MAPxx: an ExMy map gets a rename offer instead.
  core.call('map.rename', { from: name, to: 'E1M1' })
  const p = core.call('play.prepare', {}).result
  assert.equal(p.plan, undefined)
  assert.match(p.problem!.message, /MAP01–MAP32/)
  assert.match(p.problem!.suggestion ?? '', /^MAP\d\d$/)
})

test('prefabs rotate, mirror, centre and place where the pointer is', async () => {
  const core = await WasmCore.instantiate(module)
  const stairs = core.call('prefab.list', {}).result.find((f: { name: string }) => f.name.startsWith('Stairs'))
  assert.ok(stairs)
  const xs = (f: typeof stairs) => f.vertices.map((v: { x: number }) => v.x)
  const ys = (f: typeof stairs) => f.vertices.map((v: { y: number }) => v.y)
  const span = (v: number[]) => Math.max(...v) - Math.min(...v)
  const turned = core.call('prefab.transform', { fragment: stairs, op: 'rotate' }).result
  assert.equal(span(xs(turned)), span(ys(stairs)))
  assert.equal(span(ys(turned)), span(xs(stairs)))
  const mirrored = core.call('prefab.transform', { fragment: stairs, op: 'mirror' }).result
  assert.deepEqual(mirrored.linedefs.map((l: { v1: number; v2: number }) => [l.v2, l.v1]), stairs.linedefs.map((l: { v1: number; v2: number }) => [l.v1, l.v2]))
  const moved = { ...stairs, vertices: stairs.vertices.map((v: { x: number; y: number }) => ({ x: v.x + 1000, y: v.y - 640 })) }
  const centred = core.call('prefab.transform', { fragment: moved, op: 'center' }).result
  const cx = (Math.min(...xs(centred)) + Math.max(...xs(centred))) / 2, cy = (Math.min(...ys(centred)) + Math.max(...ys(centred))) / 2
  assert.ok(Math.abs(cx) <= 32 && Math.abs(cy) <= 32, `centred near the origin, got ${cx}, ${cy}`)
  assert.throws(() => core.call('prefab.transform', { fragment: stairs, op: 'spin' as 'rotate' }), /Unknown transform/)
})

test('errors come back as exceptions with state', async () => {
  const core = await WasmCore.instantiate(module)
  assert.throws(() => core.call('map.open', { name: 'NOPE' }), /NOPE/)
  assert.throws(() => core.call('edit.props', { kind: 'sector', indices: [0], patch: { bogus: 1 } }), /bogus/)
})

test('open DOOM2, check MAP01, save with nodes', { skip: !haveIWAD && 'no IWAD' }, async () => {
  const core = await WasmCore.instantiate(module)
  const data = core.stage(readFileSync(iwadPath))
  const r = core.call('file.open', { data, name: 'DOOM2.WAD' })
  assert.equal(r.state.mapName, 'MAP01')
  assert.equal(r.state.game, 'doom2')
  assert.ok((r.map?.linedefs.length ?? 0) > 300)

  const cat = core.call('res.catalog', {}).result
  assert.ok(cat.textures.length > 300)
  assert.equal(cat.palette.length, 768)

  const pic = core.call('res.picture', { kind: 'flat', name: 'FLOOR4_8' })
  assert.equal(pic.result?.width, 64)
  assert.equal(pic.blobs[pic.result!.pixels.blob].length, 64 * 64 * 4)

  const issues = core.call('check.run', {}).result
  assert.ok(Array.isArray(issues))

  const scene = core.call('scene.build', {})
  assert.ok(scene.result.batches.length > 10)
  assert.equal(scene.blobs[scene.result.vertices.blob].length % (7 * 4), 0)

  core.call('sel.mode', { mode: 'things' })
  core.call('thing.insert', { x: 0, y: 0, type: 3001 })
  const t0 = performance.now()
  const saved = core.call('file.save', {})
  const ms = performance.now() - t0
  const wad = saved.blobs[saved.result.data.blob]
  assert.equal(new TextDecoder().decode(wad.slice(0, 4)), 'PWAD')
  console.log(`  saved ${saved.result.name}: ${wad.length} bytes, nodes built in ${ms.toFixed(0)} ms`)
})

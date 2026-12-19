// Background checker: a second copy of the Swift core that mirrors the open WAD and map and runs
// BSPCore's MapChecker and RenderLimits off the main thread. Replies carry the map revision they
// checked so the page can ignore stale results.

import { WasmCore } from './wasm'
import type { WorkerReply, WorkerRequest } from './core'
import type { Issue } from './types'

let core: WasmCore | null = null
let iwad: Uint8Array | null = null
let doc: Uint8Array | null = null
let pending: WorkerRequest | null = null
let busy = false

const order = { error: 0, warning: 1, info: 2 }

self.onmessage = async (e: MessageEvent<WorkerRequest>) => {
  const m = e.data
  if (m.type === 'init' && m.module) {
    core = await WasmCore.instantiate(m.module)
    if (pending) { const p = pending; pending = null; check(p) }
  } else if (m.type === 'file') {
    if (m.which === 'iwad') iwad = m.data ?? null
    else doc = m.data ?? null
    reload()
  } else if (m.type === 'check') {
    pending = m
    if (core && !busy) { pending = null; check(m) }
  }
}

function reload() {
  if (!core) return
  try {
    core.call('file.new', {})
    if (iwad) core.call('file.setIWAD', { data: core.stage(iwad), name: 'IWAD' })
    if (doc) core.call('file.open', { data: core.stage(doc), name: 'doc.wad' })
  } catch (err) { console.warn('checker reload', err) }
}

function check(m: WorkerRequest) {
  if (!core || !m.map) return
  busy = true
  try {
    core.callRaw('map.replace', m.map)
    const basic = core.call('check.run', {}).result
    post(m.rev ?? 0, basic, true)
    // Yield so a newer map can replace this one before the slow pass.
    setTimeout(() => {
      try {
        if (pending) return
        const limits = core!.call('check.renderLimits', {}).result
        post(m.rev ?? 0, [...basic, ...limits], false)
      } finally {
        busy = false
        if (pending) { const p = pending; pending = null; check(p) }
      }
    }, 0)
  } catch (err) {
    console.warn('checker', err)
    busy = false
  }
}

function post(rev: number, issues: Issue[], partial: boolean) {
  issues.sort((a, b) => order[a.severity] - order[b.severity])
  self.postMessage({ rev, issues, partial } satisfies WorkerReply)
}

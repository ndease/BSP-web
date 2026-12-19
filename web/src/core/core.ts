// The app's connection to the Swift core.
//
// Two instances of the same WebAssembly module run:
//   • `main` on the page, for edits: synchronous, so the UI can call it on every click.
//   • a background worker (checker.worker.ts) that mirrors the map and runs the slow checks
//     (map checks, the vanilla render-limit estimate) without freezing the editor.
//
// `run()` is the one way UI code changes anything. It keeps the `state` and `map` signals
// current, so components just read them.

import { signal, batch } from '@preact/signals'
import { WasmCore, CoreError, type Reply } from './wasm'
import type { ArgsOf, CommandName, ResultOf } from './commands'
import type { Catalog, Issue, MapData, SessionState } from './types'

export const state = signal<SessionState | null>(null)
export const map = signal<MapData | null>(null)
export const catalog = signal<Catalog | null>(null)
export const issues = signal<Issue[]>([])
export const checking = signal(false)
/** Status line: the last command's message or error. */
export const status = signal<{ text: string; error?: boolean; at: number }>({ text: '', at: 0 })
export const bsp1Version = signal<string>('')

let main: WasmCore | null = null
let worker: Worker | null = null

export function flash(text: string, error = false) {
  status.value = { text, error, at: Date.now() }
}

/** Loads and compiles the core once, then starts both instances. */
export async function startCore(onProgress?: (loaded: number, total: number) => void): Promise<void> {
  const url = new URL('bsp-core.wasm', document.baseURI)
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Couldn't load the core (${res.status}). Run npm run build:core.`)
  const bytes = await readWithProgress(res, onProgress)
  const module = await WebAssembly.compile(bytes)
  main = await WasmCore.instantiate(module)
  fetch(new URL('bsp1-version.txt', document.baseURI)).then((r) => (r.ok ? r.text() : '')).then((v) => (bsp1Version.value = v.trim()))

  worker = new Worker(new URL('./checker.worker.ts', import.meta.url), { type: 'module' })
  worker.onmessage = (e: MessageEvent<WorkerReply>) => {
    if (e.data.rev !== state.value?.rev) return   // stale
    batch(() => { issues.value = e.data.issues; checking.value = e.data.partial })
  }
  worker.postMessage({ type: 'init', module } satisfies WorkerRequest)
  run('session.state', {})
  refreshCatalog()
}

async function readWithProgress(res: Response, onProgress?: (loaded: number, total: number) => void): Promise<ArrayBuffer> {
  const total = Number(res.headers.get('content-length') ?? 0)
  if (!res.body || !onProgress) return res.arrayBuffer()
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let loaded = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    chunks.push(value); loaded += value.length
    onProgress(loaded, total)
  }
  const out = new Uint8Array(loaded)
  let o = 0
  for (const c of chunks) { out.set(c, o); o += c.length }
  return out.buffer
}

export function core(): WasmCore {
  if (!main) throw new Error('Core not started')
  return main
}

/**
 * Runs a command on the main instance and applies its reply. Errors are shown in the status
 * bar and returned as `undefined`, so callers rarely need try/catch.
 */
export function run<K extends CommandName>(name: K, args: ArgsOf<K>): Reply<ResultOf<K>> | undefined {
  try {
    const reply = core().call(name, args)
    apply(reply)
    return reply
  } catch (e) {
    if (e instanceof CoreError) { apply({ state: e.state }); flash(e.message, true) }
    else { console.error(e); flash(String(e), true) }
    return undefined
  }
}

let lastResourceRev = -1

function apply(reply: Pick<Reply<unknown>, 'state' | 'map'>) {
  batch(() => {
    if (reply.map) map.value = reply.map
    state.value = reply.state
    if (reply.state.status) flash(reply.state.status)
  })
  if (reply.map) scheduleCheck()
  if (reply.state.resourceRev !== lastResourceRev) {
    lastResourceRev = reply.state.resourceRev
    if (catalog.value) refreshCatalog()
    resourceListeners.forEach((f) => f())
  }
}

function refreshCatalog() {
  try { catalog.value = core().call('res.catalog', {}).result } catch (e) { console.error(e) }
}

const resourceListeners = new Set<() => void>()
/** Called when textures/flats/sprites change (IWAD set, file opened). */
export function onResourcesChanged(f: () => void): () => void {
  resourceListeners.add(f)
  return () => resourceListeners.delete(f)
}

// MARK: Files

/** The bytes of the open document and of the IWAD, kept for play-testing (see play/play.ts). */
export const fileBytes: { doc: Uint8Array | null; iwad: Uint8Array | null } = { doc: null, iwad: null }

export async function openFile(file: File) {
  const data = new Uint8Array(await file.arrayBuffer())
  const ref = core().stage(data)
  if (run('file.open', { data: ref, name: file.name })) {
    fileBytes.doc = data
    syncWorkerFile(data, 'doc')
    flash(`Opened ${file.name}`)
  }
}

/** Sets (or with null, clears) the IWAD that supplies textures and plays the maps. Returns success. */
export function setIWADData(data: Uint8Array | null, name?: string): boolean {
  if (!data) { run('file.setIWAD', {}); fileBytes.iwad = null; syncWorkerFile(null, 'iwad'); return true }
  const ref = core().stage(data)
  if (!run('file.setIWAD', { data: ref, name })) return false
  fileBytes.iwad = data
  syncWorkerFile(data, 'iwad')
  flash(`Resources from ${name}`)
  return true
}

export async function setIWAD(file: File | null): Promise<boolean> {
  return setIWADData(file ? new Uint8Array(await file.arrayBuffer()) : null, file?.name)
}

export function saveFile() {
  const r = run('file.save', {})
  if (!r) return
  const bytes = r.blobs[r.result.data.blob]
  const blob = new Blob([bytes as BlobPart], { type: 'application/octet-stream' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = r.result.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}

// MARK: Background checks

export interface WorkerRequest {
  type: 'init' | 'file' | 'check'
  module?: WebAssembly.Module
  which?: 'doc' | 'iwad'
  data?: Uint8Array | null
  map?: string
  rev?: number
}
export interface WorkerReply { rev: number; issues: Issue[]; partial: boolean }

function syncWorkerFile(data: Uint8Array | null, which: 'doc' | 'iwad') {
  worker?.postMessage({ type: 'file', which, data: data ? data.slice() : null } satisfies WorkerRequest)
  scheduleCheck()
}

let checkTimer: ReturnType<typeof setTimeout> | undefined
function scheduleCheck() {
  clearTimeout(checkTimer)
  checkTimer = setTimeout(() => {
    if (!worker || !map.value || !state.value) return
    checking.value = true
    worker.postMessage({ type: 'check', map: JSON.stringify({ map: map.value }), rev: state.value.rev } satisfies WorkerRequest)
  }, 350)
}

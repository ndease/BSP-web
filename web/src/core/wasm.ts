// Low-level driver for the Swift WebAssembly module (core/Sources/BSPWeb/ABI.swift).
// Runs anywhere WebAssembly does: the page, a Web Worker, or Node (for tests).

import { WASI, OpenFile, File, ConsoleStdout } from '@bjorn3/browser_wasi_shim'
import type { ArgsOf, CommandName, ResultOf } from './commands'
import type { MapData, SessionState } from './types'

interface Exports {
  memory: WebAssembly.Memory
  _initialize?: () => void
  bsp_alloc(size: number): number
  bsp_free(ptr: number): void
  bsp_stage(ptr: number, len: number): number
  bsp_call(namePtr: number, nameLen: number, argsPtr: number, argsLen: number): number
  bsp_result_ptr(): number
  bsp_result_len(): number
  bsp_blob_ptr(i: number): number
  bsp_blob_len(i: number): number
}

export interface Reply<R> {
  result: R
  state: SessionState
  /** Present when the map changed since the previous reply. */
  map?: MapData
  /** Binary outputs referenced by `{blob: n}` in `result`. Copied out of wasm memory. */
  blobs: Uint8Array[]
}

export class CoreError extends Error {
  readonly state: SessionState
  constructor(message: string, state: SessionState) { super(message); this.state = state }
}

const encoder = new TextEncoder()
const decoder = new TextDecoder()

export class WasmCore {
  private readonly x: Exports
  private constructor(x: Exports) { this.x = x }

  /** Instantiates a compiled module. Each instance holds its own editing session. */
  static async instantiate(module: WebAssembly.Module): Promise<WasmCore> {
    const log = (prefix: string) => ConsoleStdout.lineBuffered((line) => console.log(`[core${prefix}] ${line}`))
    const wasi = new WASI([], [], [new OpenFile(new File([])), log(''), log(':err')])
    const instance = await WebAssembly.instantiate(module, { wasi_snapshot_preview1: wasi.wasiImport })
    wasi.initialize(instance as unknown as { exports: { memory: WebAssembly.Memory; _initialize?: () => unknown } })
    return new WasmCore(instance.exports as unknown as Exports)
  }

  private write(bytes: Uint8Array): number {
    const ptr = this.x.bsp_alloc(bytes.length)
    new Uint8Array(this.x.memory.buffer, ptr, bytes.length).set(bytes)
    return ptr
  }

  /** Stages binary input for the next call; pass the returned ref in its args. */
  stage(bytes: Uint8Array): { blob: number } {
    const ptr = this.write(bytes)
    const id = this.x.bsp_stage(ptr, bytes.length)
    this.x.bsp_free(ptr)
    return { blob: id }
  }

  /** Calls a command synchronously. Throws CoreError when the Swift side throws. */
  call<K extends CommandName>(name: K, args: ArgsOf<K>): Reply<ResultOf<K>> {
    return this.callRaw(name, JSON.stringify(args ?? {})) as Reply<ResultOf<K>>
  }

  /** Same as `call` with args already serialized (the worker forwards JSON untouched). */
  callRaw(name: string, argsJSON: string): Reply<unknown> {
    const n = encoder.encode(name), a = encoder.encode(argsJSON)
    const np = this.write(n), ap = this.write(a)
    const status = this.x.bsp_call(np, n.length, ap, a.length)
    this.x.bsp_free(np); this.x.bsp_free(ap)
    const mem = this.x.memory.buffer
    const text = decoder.decode(new Uint8Array(mem, this.x.bsp_result_ptr(), this.x.bsp_result_len()))
    const reply = JSON.parse(text)
    const blobs: Uint8Array[] = []
    for (let i = 0; ; i++) {
      const len = this.x.bsp_blob_len(i)
      if (this.x.bsp_blob_ptr(i) === 0) break
      blobs.push(new Uint8Array(mem, this.x.bsp_blob_ptr(i), len).slice())
    }
    if (status !== 0) throw new CoreError(reply.error ?? 'Core error', reply.state)
    return { result: reply.result, state: reply.state, map: reply.map ?? undefined, blobs }
  }
}

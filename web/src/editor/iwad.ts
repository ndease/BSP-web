// The IWAD choice: the bundled Freedoom: Phase 2, the user's own IWAD, or none. The IWAD
// supplies textures in the editor and is the game the play-test runs (see play/play.ts).
//
// The choice is remembered across reloads: Freedoom by name (it is re-fetched, normally from the
// HTTP cache), the user's own IWAD by keeping its bytes in IndexedDB, since a page can't reopen a
// file from disk by itself.

import { signal } from '@preact/signals'
import { setIWADData, flash } from '../core/core'

export type IWADChoice = 'none' | 'freedoom' | 'own'

export const FREEDOOM_FILE = 'freedoom2.wad'
export const FREEDOOM_TITLE = 'Freedoom: Phase 2'

/** What the user picked. 'own' covers any IWAD they supplied (picked, or Alt-dropped). */
export const iwadChoice = signal<IWADChoice>('none')
/** Download progress of Freedoom, 0…1, while it loads. */
export const freedoomProgress = signal<number | null>(null)

// MARK: Freedoom

let freedoom: Promise<Uint8Array> | null = null

/** Freedoom: Phase 2 from play/, fetched once per page load (and then from the HTTP cache). */
export function loadFreedoom(): Promise<Uint8Array> {
  freedoom ??= (async () => {
    const res = await fetch(`play/${FREEDOOM_FILE}`)
    if (!res.ok) throw new Error(`Freedoom isn't installed (run scripts/fetch-freedoom.sh)`)
    const total = Number(res.headers.get('content-length')) || 0
    if (!res.body || !total) return new Uint8Array(await res.arrayBuffer())
    const out = new Uint8Array(total)
    const reader = res.body.getReader()
    let at = 0
    freedoomProgress.value = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        out.set(value, at)
        at += value.length
        freedoomProgress.value = at / total
      }
    } finally {
      freedoomProgress.value = null
    }
    return out
  })()
  freedoom.catch(() => { freedoom = null })
  return freedoom
}

// MARK: Choosing

export async function useFreedoom(): Promise<boolean> {
  try {
    const data = await loadFreedoom()
    if (!setIWADData(data, FREEDOOM_FILE)) return false
    iwadChoice.value = 'freedoom'
    remember('freedoom')
    void stored.clear()
    return true
  } catch (e) {
    flash(e instanceof Error ? e.message : String(e), true)
    return false
  }
}

/** Uses an IWAD the user supplied and keeps it for next time. */
export async function useOwnIWAD(file: File): Promise<boolean> {
  const data = new Uint8Array(await file.arrayBuffer())
  if (!setIWADData(data, file.name)) return false
  iwadChoice.value = 'own'
  remember('own')
  void stored.put(file.name, data)
  return true
}

/** Opens the file picker for the user's own IWAD (FileInputs in panels/Chrome.tsx). */
export function chooseOwnIWAD() {
  document.getElementById('open-iwad')?.click()
}

export function clearIWAD() {
  setIWADData(null)
  iwadChoice.value = 'none'
  remember('none')
  void stored.clear()
  flash('No IWAD: textures show as placeholders, and PLAY uses Freedoom')
}

/** Reapplies the last choice at startup. */
export async function restoreIWADChoice() {
  const last = localStorage.getItem(KEY) as IWADChoice | null
  if (last === 'freedoom') { await useFreedoom(); return }
  if (last === 'own') {
    const saved = await stored.get().catch(() => null)
    if (saved && setIWADData(saved.data, saved.name)) iwadChoice.value = 'own'
    else remember('none')
  }
}

const KEY = 'bsp-web.iwad'
function remember(c: IWADChoice) {
  try { if (c === 'none') localStorage.removeItem(KEY); else localStorage.setItem(KEY, c) } catch { /* private mode */ }
}

// MARK: IndexedDB copy of the user's own IWAD

const stored = {
  db(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open('bsp-web', 1)
      req.onupgradeneeded = () => req.result.createObjectStore('iwad')
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
  },
  async tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
    const db = await this.db()
    return new Promise<T>((resolve, reject) => {
      const req = f(db.transaction('iwad', mode).objectStore('iwad'))
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    }).finally(() => db.close())
  },
  put(name: string, data: Uint8Array) { return this.tx('readwrite', (s) => s.put({ name, data }, 'own')).catch(() => {}) },
  get() { return this.tx<{ name: string; data: Uint8Array } | undefined>('readonly', (s) => s.get('own')) },
  clear() { return this.tx('readwrite', (s) => s.delete('own')).catch(() => {}) },
}

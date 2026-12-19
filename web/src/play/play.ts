// Test play: runs the map in a browser build of PrBoom+ (Dwasm) with Freedoom or the user's
// IWAD. The session (Session+Play.swift) picks the IWAD, checks the map name and builds the
// test PWAD; this file fetches what the engine needs and opens the overlay (PlayOverlay.tsx),
// which hosts public/play/index.html in an iframe.
//
// BSP-1: EditorDocument.testPlay, PlayButton (EditorView.swift).

import { signal } from '@preact/signals'
import { run, flash, fileBytes, state } from '../core/core'
import { cameraMark } from '../editor/store'
import type { PlayIWAD } from '../core/types'
import { loadFreedoom, FREEDOOM_FILE } from '../editor/iwad'

export interface PlayRun {
  map: string
  iwadName: string
  iwad: Uint8Array
  pwad: Uint8Array
  args: string[]
  fromCamera: boolean
}

/** The run in progress; the overlay shows while this is set. */
export const playing = signal<PlayRun | null>(null)
/** A map name the game can't start, with a suggested rename (shown as a dialog). */
export const renameOffer = signal<{ message: string; suggestion?: string; fromCamera: boolean } | null>(null)
async function iwadBytes(kind: PlayIWAD): Promise<Uint8Array | null> {
  switch (kind) {
    case 'document': return fileBytes.doc
    case 'iwad': return fileBytes.iwad
    case 'freedoom2': return loadFreedoom()
  }
}

/** Builds nodes and plays the current map; with `fromCamera`, player 1 starts at the 3D camera. */
export async function playTest(fromCamera = false) {
  if (playing.value) return
  const r = run('play.prepare', fromCamera ? { camera: cameraMark.value } : {})
  if (!r) return
  const { plan, problem } = r.result
  if (problem) { renameOffer.value = { ...problem, fromCamera }; return }
  if (!plan) return
  const pwad = r.blobs[plan.data.blob].slice()
  try {
    if (plan.iwad === 'freedoom2') flash('Loading Freedoom…')
    const iwad = await iwadBytes(plan.iwad)
    if (!iwad) { flash(`Open ${plan.iwadName} again to play with it`, true); return }
    const iwadName = plan.iwad === 'freedoom2' ? FREEDOOM_FILE : plan.iwadName
    playing.value = { map: plan.map, iwadName, iwad, pwad, args: plan.args, fromCamera }
    flash(`Playing ${plan.map} with ${plan.iwadName}${fromCamera ? ' from the 3D camera' : ''}`)
  } catch (e) {
    flash(e instanceof Error ? e.message : String(e), true)
  }
}

/** Renames the map to the suggested name, then plays it. */
export function renameAndPlay() {
  const offer = renameOffer.value
  renameOffer.value = null
  const from = state.value?.mapName
  if (!offer?.suggestion || !from) return
  const r = run('map.rename', { from, to: offer.suggestion })
  if (!r) return
  if (r.result) { flash(r.result, true); return }   // the session's reason it couldn't rename
  void playTest(offer.fromCamera)
}

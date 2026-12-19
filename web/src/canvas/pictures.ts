// Textures, flats and sprites decoded by the core (in the game's palette), cached as canvases
// for the 2D map and the pickers. Cleared whenever resources change.

import { core, onResourcesChanged } from '../core/core'

export type PictureKind = 'texture' | 'flat' | 'sprite'
export interface Pic { canvas: HTMLCanvasElement; width: number; height: number; leftOffset: number; topOffset: number }

const cache = new Map<string, Pic | null>()
const patterns = new Map<string, CanvasPattern | null>()
const urls = new Map<string, string>()

onResourcesChanged(() => { cache.clear(); patterns.clear(); urls.clear() })

export function picture(kind: PictureKind, name: string): Pic | null {
  const key = kind + ':' + name.toUpperCase()
  const hit = cache.get(key)
  if (hit !== undefined) return hit
  let pic: Pic | null = null
  try {
    const r = core().call('res.picture', { kind, name })
    if (r.result) {
      const { width, height, leftOffset, topOffset } = r.result
      const canvas = document.createElement('canvas')
      canvas.width = width; canvas.height = height
      const px = r.blobs[r.result.pixels.blob]
      canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px), width, height), 0, 0)
      pic = { canvas, width, height, leftOffset, topOffset }
    }
  } catch (e) { console.warn(e) }
  cache.set(key, pic)
  return pic
}

/** A repeating pattern for filling sectors with their floor flat. */
export function flatPattern(ctx: CanvasRenderingContext2D, name: string): CanvasPattern | null {
  const key = name.toUpperCase()
  if (patterns.has(key)) return patterns.get(key)!
  const p = picture('flat', name)
  const pat = p ? ctx.createPattern(p.canvas, 'repeat') : null
  patterns.set(key, pat)
  return pat
}

/** A data URL for <img> swatches in panels. */
export function pictureURL(kind: PictureKind, name: string): string | null {
  if (!name || name === '-') return null
  const key = kind + ':' + name.toUpperCase()
  if (urls.has(key)) return urls.get(key)!
  const p = picture(kind, name)
  const url = p ? p.canvas.toDataURL() : null
  if (url) urls.set(key, url)
  return url
}

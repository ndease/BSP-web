// The play-test overlay: an iframe running public/play/index.html (the Dwasm engine), and the
// dialog offered when the game can't start the map's name. See play.ts.

import { useEffect, useRef } from 'preact/hooks'
import { flash } from '../core/core'
import { Modal } from '../components/controls'
import { playing, renameOffer, renameAndPlay } from './play'
import { freedoomProgress } from '../editor/iwad'

export function PlayOverlay() {
  const run = playing.value
  const frame = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    if (!run) return
    const close = () => (playing.value = null)
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== location.origin || e.source !== frame.current?.contentWindow) return
      const msg = e.data as { type: string; message?: string }
      if (msg.type === 'exit') {
        close()
      } else if (msg.type === 'error') {
        flash(`Play-test: ${msg.message}`, true)
      }
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close() } }
    window.addEventListener('message', onMessage)
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('message', onMessage); window.removeEventListener('keydown', onKey) }
  }, [run])

  // The page's message listener is in place once it has loaded.
  const start = () => {
    const w = frame.current?.contentWindow
    if (!run || !w) return
    const { iwad, iwadName, pwad, args } = run
    w.postMessage({ type: 'start', iwad, iwadName, pwad, args }, location.origin)
    frame.current!.focus()
  }

  const offer = renameOffer.value
  const progress = freedoomProgress.value

  return (
    <>
      {run && (
        <div class="play-overlay">
          <header>
            <span class="label">PLAYING</span>
            <span class="mono">{run.map}</span>
            <span class="dim mono">{run.iwadName}{run.fromCamera ? ' · from 3D camera' : ''}</span>
            <span class="dim hint">Click the game to capture the mouse · Esc frees it</span>
            <div class="spacer" />
            <span class="dim credits">
              <a href="https://github.com/GMH-Code/Dwasm" target="_blank" rel="noreferrer">Dwasm</a> (PrBoom+,{' '}
              <a href="play/ENGINE-COPYING.txt" target="_blank">GPL</a>)
              {run.iwadName === 'freedoom2.wad' && <> · <a href="https://freedoom.github.io" target="_blank" rel="noreferrer">Freedoom</a>{' '}
                (<a href="play/FREEDOOM-COPYING.txt" target="_blank">BSD</a>)</>}
            </span>
            <button class="tool primary" onClick={() => (playing.value = null)}>BACK TO EDITOR</button>
          </header>
          {/* A fresh iframe per run: the engine can't be restarted in place. */}
          <iframe ref={frame} src="play/index.html" title={`Playing ${run.map}`} allow="fullscreen; pointer-lock" onLoad={start} />
        </div>
      )}
      {progress !== null && (
        <div class="play-loading">
          Loading Freedoom… {Math.round(progress * 100)}%
          <progress value={progress} max={1} />
        </div>
      )}
      {offer && (
        <Modal title="Can't play this map" onClose={() => (renameOffer.value = null)}>
          <p class="dialog-text">{offer.message}</p>
          <div class="dialog-actions">
            <button class="tool" onClick={() => (renameOffer.value = null)}>CANCEL</button>
            {offer.suggestion && (
              <button class="tool primary" onClick={renameAndPlay}>RENAME TO {offer.suggestion} AND PLAY</button>
            )}
          </div>
        </Modal>
      )}
    </>
  )
}

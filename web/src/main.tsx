import { render } from 'preact'
import { startCore, openFile } from './core/core'
import { restoreIWADChoice } from './editor/iwad'
import { App } from './App'
import './styles.css'

const root = document.getElementById('app')!
root.innerHTML = '<div class="boot"><div class="label">BSP-1</div><div class="bar"><i></i></div><div class="mono dim" id="boot-msg">Loading core…</div></div>'
const bar = root.querySelector('.bar i') as HTMLElement
const msg = root.querySelector('#boot-msg') as HTMLElement

startCore((loaded, total) => {
  const mb = (n: number) => (n / 1048576).toFixed(1)
  if (total) bar.style.width = `${Math.round(loaded / total * 100)}%`
  msg.textContent = `Loading core… ${mb(loaded)}${total ? ` / ${mb(total)}` : ''} MB`
})
  .then(async () => {
    root.innerHTML = ''
    render(<App />, root)
    await restoreIWADChoice()
    // Development: ?wad=DOOM2.WAD opens web/dev-wads/DOOM2.WAD (put files or symlinks there).
    const dev = import.meta.env.DEV && new URLSearchParams(location.search).get('wad')
    if (dev) {
      const r = await fetch(`/dev-wads/${encodeURIComponent(dev)}`)
      if (r.ok) await openFile(new File([await r.arrayBuffer()], dev))
    }
  })
  .catch((e) => { console.error(e); msg.textContent = String(e.message ?? e); msg.classList.add('err') })

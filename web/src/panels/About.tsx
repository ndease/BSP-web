// About BSP-1 Web: copyright, licence, where to get the source, and third-party credits.
// GPLv3 section 5(d): an interactive program shows "Appropriate Legal Notices".

import { Modal } from '../components/controls'
import { bsp1Version } from '../core/core'

const BSP1_REPO = 'https://github.com/ndease/BSP-1'
const DWASM_REPO = 'https://github.com/GMH-Code/Dwasm'

const ext = { target: '_blank', rel: 'noreferrer' }

export function About({ onClose }: { onClose: () => void }) {
  const source = __SOURCE_URL__
  return (
    <Modal title="ABOUT BSP-1 WEB" onClose={onClose}>
      <div class="about">
        <p class="about-title">BSP-1 · Doom level editor for the web</p>
        <p class="mono dim">Copyright © 2026 Nicholas E. Dease</p>

        <p>
          This program is free software: you can redistribute it and/or modify it under the terms of
          the GNU General Public License, version 3, as published by the Free Software Foundation.
        </p>
        <p>
          It is distributed in the hope that it will be useful, but <strong>without any warranty</strong>;
          without even the implied warranty of merchantability or fitness for a particular purpose.
          See the GNU General Public License for more details.
        </p>
        <p class="about-links">
          <a href="LICENSE.txt" {...ext}>Read the licence (GPL-3.0)</a>
          {source
            ? <a href={source} {...ext}>Source code</a>
            : <span class="dim">Source code: the repository this site was built from</span>}
        </p>
        <p class="mono dim about-build">
          Built from {__BUILD_COMMIT__ ? <>BSP-web {__BUILD_COMMIT__} · </> : null}
          BSP-1 <a href={`${BSP1_REPO}/commit/${bsp1Version.value}`} {...ext}>{bsp1Version.value}</a>
        </p>

        <div class="label">INCLUDES</div>
        <ul class="about-credits">
          <li><a href={BSP1_REPO} {...ext}>BSP-1</a>, the editing engine (BSPCore) · GPL-3.0</li>
          <li>
            <a href={DWASM_REPO} {...ext}>Dwasm</a> (PrBoom+ and PrBoomX) for play-testing, with SDL2 · GPL-2.0-or-later ·{' '}
            <a href="play/ENGINE-COPYING.txt" {...ext}>licence</a>
          </li>
          <li>
            <a href="https://freedoom.github.io" {...ext}>Freedoom: Phase 2</a> · BSD-3-Clause ·{' '}
            <a href="play/FREEDOOM-COPYING.txt" {...ext}>licence</a> · <a href="play/FREEDOOM-CREDITS.txt" {...ext}>credits</a>
          </li>
          <li>Swift standard library and Foundation · Apache-2.0 with Runtime Library Exception</li>
          <li>Preact and @preact/signals · MIT · browser_wasi_shim · MIT or Apache-2.0</li>
        </ul>

        <p class="dim about-fine">
          DOOM is a trademark of id Software. BSP-1 is not affiliated with or endorsed by id Software,
          ZeniMax or Bethesda. IWADs you open stay in your browser and are never uploaded.
        </p>
      </div>
    </Modal>
  )
}

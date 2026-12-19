import { defineConfig, type Plugin } from 'vite'
import preact from '@preact/preset-vite'
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))

function git(args: string): string {
  try { return execSync(`git ${args}`, { cwd: root, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim() } catch { return '' }
}

/** The repository's web address from `git remote get-url origin` (SSH or HTTPS), or '' if none. */
function sourceURL(): string {
  const remote = git('remote get-url origin')
  const ssh = /^git@([^:]+):(.+?)(\.git)?$/.exec(remote)
  if (ssh) return `https://${ssh[1]}/${ssh[2]}`
  return /^https?:\/\//.test(remote) ? remote.replace(/\.git$/, '') : ''
}

/** Serves the repository's LICENSE as LICENSE.txt in dev and ships it with the build (GPL: give
 *  recipients a copy of the licence). */
function licenseFile(): Plugin {
  const text = () => readFileSync(new URL('../LICENSE', import.meta.url), 'utf8')
  return {
    name: 'bsp-license',
    configureServer(server) {
      server.middlewares.use('/LICENSE.txt', (_req, res) => { res.setHeader('Content-Type', 'text/plain; charset=utf-8'); res.end(text()) })
    },
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'LICENSE.txt', source: text() }) },
  }
}

// `base: './'` keeps the build relocatable (GitHub Pages project sites, any subfolder).
export default defineConfig({
  base: './',
  plugins: [preact(), licenseFile()],
  define: {
    // Shown in the About dialog (panels/About.tsx), as GPL's "where to get the source".
    __SOURCE_URL__: JSON.stringify(process.env.BSP_SOURCE_URL ?? sourceURL()),
    __BUILD_COMMIT__: JSON.stringify(git('rev-parse --short HEAD')),
  },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
})

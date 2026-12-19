import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'

// `base: './'` keeps the build relocatable (GitHub Pages project sites, any subfolder).
export default defineConfig({
  base: './',
  plugins: [preact()],
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
})

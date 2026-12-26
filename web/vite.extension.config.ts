// Builds the views of the extension's side panel, src/panel/, into extension/build/. Run it again after a
// change there: npm --prefix web run extension
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

// The scripts of the extension stay separate files, which need no build.
const scripts: Plugin = {
  name: 'extension-scripts',
  enforce: 'pre',
  resolveId: (id) => /^@(extension|shared)\//.test(id) ? { id: id.replace('@extension', '').replace('@shared', '/shared'), external: 'absolute' } : null,
  // The font may only be passed on together with its licence.
  generateBundle() { this.emitFile({ type: 'asset', fileName: 'Geist-LICENSE.txt', source: readFileSync('node_modules/@fontsource-variable/geist/LICENSE') }) },
}

export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: './',
  publicDir: false,
  plugins: [scripts, react(), tailwindcss()],
  resolve: { alias: { '@/': fileURLToPath(new URL('./src/', import.meta.url)) } },
  build: {
    outDir: '../extension/build',
    emptyOutDir: true,
    target: 'chrome123',
    rolldownOptions: { input: 'src/panel/panel.tsx', output: { entryFileNames: 'panel.js', assetFileNames: '[name][extname]' } },
  },
})

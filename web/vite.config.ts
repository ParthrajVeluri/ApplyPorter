// Builds the portal. The address and public key of Supabase come from .env in the project folder.
// Only the names below may reach the browser, so a secret in that file never can.
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The portal and the server share one address, so the browser needs no extra check per request.
const proxy = {
  '/api': {
    target: process.env.API_URL ?? 'http://localhost:8000',
    changeOrigin: true,
    rewrite: (path: string) => path.replace('/api', ''),
  },
}

// The extension and the portal read and write the user's folder with the same code.
const shared = fileURLToPath(new URL('../extension/shared', import.meta.url))

export default defineConfig({
  plugins: [react(), tailwindcss()],
  envDir: '..',
  envPrefix: ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY'],
  resolve: { alias: { '@shared': shared, '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: { port: 5173, strictPort: true, proxy, fs: { allow: ['.', shared] } }, // nothing else of the project
  preview: { port: 5173, strictPort: true, proxy },
})

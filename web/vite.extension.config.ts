// Copies the login library into the extension, which has no build step of its own. Run it again
// after an update of the library: npm --prefix web run extension
import { defineConfig } from 'vite'

export default defineConfig({
  publicDir: false,
  build: {
    outDir: '../extension/vendor',
    emptyOutDir: true,
    target: 'chrome123',
    lib: { entry: 'node_modules/@supabase/auth-js/dist/module/index.js', formats: ['es'], fileName: () => 'supabase-auth.js' },
  },
})

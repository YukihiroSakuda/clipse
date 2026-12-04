import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const SRC = resolve(here, '../../src')
const stub = (name: string) => resolve(here, 'stubs', `${name}.ts`)

// Renders the real routes with the Tauri API replaced by stubs. See README.md
// for why this exists.
export default defineConfig({
  root: here,
  // Fixture images are served from the web root: /capture.jpg, /thumb-0.jpg …
  publicDir: resolve(here, 'fixtures'),
  plugins: [react()],
  resolve: {
    alias: [
      { find: '@app', replacement: SRC },
      { find: '@tauri-apps/api/webviewWindow', replacement: stub('webviewWindow') },
      { find: '@tauri-apps/api/event', replacement: stub('event') },
      { find: '@tauri-apps/api/window', replacement: stub('window') },
      { find: '@tauri-apps/api/dpi', replacement: stub('dpi') },
      { find: '@tauri-apps/api/app', replacement: stub('app') },
      { find: '@tauri-apps/api/core', replacement: stub('core') },
      { find: '@tauri-apps/plugin-updater', replacement: stub('updater') },
      { find: '@tauri-apps/plugin-process', replacement: stub('process') },
    ],
  },
  server: { port: 5199, strictPort: true, fs: { allow: [resolve(here, '../..')] } },
})

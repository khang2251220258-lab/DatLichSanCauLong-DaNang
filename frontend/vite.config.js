import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const apiOnly = env.VITE_PUBLIC_CATALOG_MODE === 'api-only'
  return {
    cacheDir: resolve(tmpdir(), 'booking-santhethao-vite', String(process.pid)),
    plugins: [react()],
    resolve: apiOnly ? {
      alias: [{
        find: /.*\/DemoCatalog$/,
        replacement: fileURLToPath(new URL('./src/config/DisabledDemoCatalog.jsx', import.meta.url)),
      }],
    } : undefined,
    server: { port: 5173, strictPort: true },
  }
})

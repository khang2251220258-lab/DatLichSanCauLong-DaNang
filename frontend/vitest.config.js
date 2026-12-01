import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
export default defineConfig({
  cacheDir: resolve(tmpdir(), 'booking-santhethao-vitest', String(process.pid)),
  plugins: [react()],
  test: { environment: 'jsdom', setupFiles: ['./test/setup.js'], exclude: ['e2e/**', 'node_modules/**', 'dist/**'] },
});

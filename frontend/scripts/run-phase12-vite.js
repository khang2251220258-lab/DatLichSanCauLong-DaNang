import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

if (process.env.VITE_PHASE12_LOCAL_UAT !== '1' || process.env.VITE_API_BASE_URL !== 'http://127.0.0.1:3300/api/v1') {
  throw new Error('PHASE12_FRONTEND_CONFIGURATION_BLOCKED');
}
const server = await createServer({
  configFile: false,
  envDir: false,
  cacheDir: join(tmpdir(), 'booking-phase12-vite', String(process.pid)),
  plugins: [react()],
  server: {host:'127.0.0.1',port:5183,strictPort:true},
});
await server.listen();

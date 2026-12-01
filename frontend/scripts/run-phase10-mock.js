import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
process.env.VITE_API_BASE_URL='http://127.0.0.1:41731/api/v1';
process.env.VITE_BOOKING_V3_FLOW_VARIANT='DIRECT_OWNER_CONTACT';
const {createServer}=await import('vite');
const server=await createServer({root,configLoader:'runner',
  server:{host:'127.0.0.1',port:41736,strictPort:true}});
try {
  await server.listen();
  const child=spawn(process.execPath,['node_modules/@playwright/test/cli.js','test',
    '--config=playwright.phase10-mock.config.js'],{cwd:root,stdio:'inherit'});
  const [code]=await once(child,'exit');
  process.exitCode=code ?? 1;
} finally {
  await server.close();
}

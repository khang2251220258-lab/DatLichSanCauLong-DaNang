import { Client } from 'pg';
import { pathToFileURL } from 'node:url';
import { demoBootstrapTarget, demoPgConfig, inspectDemoTarget } from './booking-v3-demo-safety.js';

const safe = error => String(error?.message || 'BOOKING_V3_DEMO_INSPECTION_FAILED').replace(/[^A-Z0-9_]/gi, '_').slice(0, 120);
export async function inspectDemoBootstrap(env = process.env, ClientClass = Client) {
  const target = demoBootstrapTarget(env);
  const client = new ClientClass(demoPgConfig(env, { bootstrap: true }));
  try {
    await client.connect();
    const identity = await inspectDemoTarget(client, target, { requirePinnedOid: false });
    return Object.freeze({ identity, fingerprint: target.fingerprint });
  } finally { await client.end().catch(() => {}); }
}
async function main() {
  try {
    const result = await inspectDemoBootstrap();
    console.log('BOOKING V3 DEMO IDENTITY INSPECTION: PASS');
    console.log(`DATABASE: ${result.identity.database}`);
    console.log(`DATABASE USER: ${result.identity.user}`);
    console.log(`DATABASE OID: ${result.identity.databaseOid}`);
    console.log(`SERVER ADDRESS: ${result.identity.serverAddress}`);
    console.log(`TARGET FINGERPRINT: ${result.fingerprint}`);
    console.log('DATABASE WRITES: NONE');
  } catch (error) {
    console.error('BOOKING V3 DEMO IDENTITY INSPECTION: BLOCKED');
    console.error(`SAFE ERROR: ${safe(error)}`);
    console.error('DATABASE WRITES: NONE');
    process.exitCode = 1;
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

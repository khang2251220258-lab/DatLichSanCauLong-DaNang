import { pathToFileURL } from 'node:url';
import { cleanupManualSession } from './booking-v3-manual-session-cleanup.js';
async function main(){const manifest=process.argv.slice(2).find(value=>value.startsWith('--manifest='))?.slice(11);
  try{const result=await cleanupManualSession(process.env,manifest);console.log('BOOKING V3 MANUAL SESSION CLEANUP: PASS');console.log(`RUN ID: ${result.runId}`);console.log(`EVIDENCE MANIFEST RETAINED: ${result.manifestPath}`);}
  catch(error){console.error('BOOKING V3 MANUAL SESSION CLEANUP: BLOCKED');console.error(`SAFE ERROR: ${String(error?.message||'CLEANUP_FAILED').replace(/[^A-Z0-9_]/gi,'_').slice(0,140)}`);console.error('MANIFEST RETAINED: YES');process.exitCode=1;}}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();

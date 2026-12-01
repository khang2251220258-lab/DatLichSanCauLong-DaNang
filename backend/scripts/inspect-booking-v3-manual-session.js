import { pathToFileURL } from 'node:url';
import { inspectManualSession } from './booking-v3-manual-session-cleanup.js';
async function main(){const manifest=process.argv.slice(2).find(value=>value.startsWith('--manifest='))?.slice(11);
  try {const result=await inspectManualSession(process.env,manifest);console.log('BOOKING V3 MANUAL SESSION INSPECTION: PASS');console.log(`RUN ID: ${result.runId}`);
    for(const [key,values] of Object.entries(result.preview))console.log(`${key.toUpperCase()}: ${values.length}`);console.log('DATABASE WRITES: NONE');}
  catch(error){console.error('BOOKING V3 MANUAL SESSION INSPECTION: BLOCKED');console.error(`SAFE ERROR: ${String(error?.message||'INSPECTION_FAILED').replace(/[^A-Z0-9_]/gi,'_').slice(0,140)}`);console.error('DATABASE WRITES: NONE');process.exitCode=1;}}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await main();

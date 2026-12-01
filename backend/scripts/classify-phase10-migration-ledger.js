import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PINNED_MIGRATION_INVENTORY } from './audit-production-database.js';

const draftName = '20261124000000_recurring_booking_v3_direct';
const draftPath = new URL('../prisma/migrations/'+draftName+'/migration.sql',import.meta.url);

export function classifyPhase10Ledger(rows, pins = PINNED_MIGRATION_INVENTORY,
  draft = {name:draftName,checksum:createHash('sha256').update(readFileSync(draftPath)).digest('hex')}) {
  const blocked = reason => ({state:'BLOCKED',reason,productionApproval:false,rehearsalApproval:false});
  if (!Array.isArray(rows) || !rows.length) return blocked('NO_MIGRATION_EVIDENCE');
  if (rows.some(row => !row || typeof row.migration_name !== 'string' || !/^[a-f0-9]{64}$/.test(row.checksum)
    || row.started !== true || row.finished !== true || row.rolled_back !== false)) return blocked('INCOMPLETE_OR_ROLLED_BACK_HISTORY');
  if (new Set(rows.map(row=>row.migration_name)).size !== rows.length) return blocked('DUPLICATE_MIGRATION_NAME');
  const expected=[...pins,draft];
  if (rows.some((row,index)=>row.migration_name !== expected[index]?.name)) return blocked('UNEXPECTED_MIGRATION_OR_ORDER');
  if (rows.some((row,index)=>row.checksum !== expected[index].checksum)) return blocked('MIGRATION_CHECKSUM_MISMATCH');
  const baselineMatches=rows.length>=pins.length;
  return {
    state:rows.length===expected.length ? 'DRAFT_PRESENT_EXACT_REVIEW_REQUIRED'
      : baselineMatches ? 'PINNED_BASELINE_ONLY' : 'OLDER_PINNED_PREFIX',
    pinnedApplied:Math.min(rows.length,pins.length),
    draftState:rows.length===expected.length?'PRESENT':'ABSENT',
    productionApproval:false,rehearsalApproval:false,
  };
}

if (process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  try {
    if (process.argv.length!==3) throw new Error('EXPECTED_LEDGER_JSON_FILE');
    const report=classifyPhase10Ledger(JSON.parse(readFileSync(process.argv[2],'utf8').replace(/^\uFEFF/,'')));
    process.stdout.write(JSON.stringify(report,null,2)+'\n');
    if (report.state==='BLOCKED') process.exitCode=1;
  } catch {
    process.stdout.write(JSON.stringify({state:'BLOCKED',reason:'LEDGER_INPUT_UNREADABLE',productionApproval:false,rehearsalApproval:false})+'\n');
    process.exitCode=1;
  }
}

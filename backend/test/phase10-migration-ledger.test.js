import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyPhase10Ledger } from '../scripts/classify-phase10-migration-ledger.js';

const pins=[{name:'old1',checksum:'a'.repeat(64)},{name:'old2',checksum:'b'.repeat(64)}];
const draft={name:'draft',checksum:'c'.repeat(64)};
const row=entry=>({migration_name:entry.name,checksum:entry.checksum,started:true,finished:true,rolled_back:false});
const run=rows=>classifyPhase10Ledger(rows,pins,draft);
const baseline=pins.map(row);

test('ledger separates older baseline, exact pinned baseline and present draft without granting approval',()=>{
  assert.equal(run(baseline.slice(0,1)).state,'OLDER_PINNED_PREFIX');
  assert.equal(run(baseline).state,'PINNED_BASELINE_ONLY');
  const result=run([...baseline,row(draft)]);
  assert.equal(result.state,'DRAFT_PRESENT_EXACT_REVIEW_REQUIRED');
  assert.equal(result.productionApproval,false);
  assert.equal(result.rehearsalApproval,false);
});
test('ledger blocks missing, unfinished, rolled-back, duplicate, reordered and altered histories',()=>{
  const cases=[
    [[], 'NO_MIGRATION_EVIDENCE'],
    [[{...baseline[0],finished:false}], 'INCOMPLETE_OR_ROLLED_BACK_HISTORY'],
    [[{...baseline[0],rolled_back:true}], 'INCOMPLETE_OR_ROLLED_BACK_HISTORY'],
    [[...baseline,baseline[1]], 'DUPLICATE_MIGRATION_NAME'],
    [[...baseline].reverse(), 'UNEXPECTED_MIGRATION_OR_ORDER'],
    [[...baseline,{...row(draft),checksum:'d'.repeat(64)}], 'MIGRATION_CHECKSUM_MISMATCH'],
  ];
  for(const [rows,reason] of cases) assert.equal(run(rows).reason,reason);
});

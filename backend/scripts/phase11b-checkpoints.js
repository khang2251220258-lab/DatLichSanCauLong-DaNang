import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectPhase11bSuccessor } from './inspect-phase11b-successor.js';
import { sha256 } from './phase11b-local-safety.js';
import { CONSTRAINT_METADATA_PIN } from './phase11b-constraint-diagnostics.js';
import { digest } from './phase11b-restore-diagnostics.js';

export const TARGET_RUN_ID='6f58d016-f790-4786-84b3-ba6147523e70';
export const M3_CHECKPOINT='5b163ec3855eb180ccdd4e2dfd33cb5e7cf16cec274f6522e9bdd09253d1db07';
export const REFERENCE_LOCALE='Vietnamese_Vietnam.1252';
// Extracted offline from the pinned archive COPY for public._prisma_migrations.
const ledgerRows=[
  ['20260922000000_init','88e951537a8d1041d9aff1575cb4bf385ccd460d83fa59f8569d694df72b0d42','05:23:23.952005','05:23:47.147413'],
  ['20261015000000_booking_v2_foundation','e6bcd2b52e4fc65968df28d3370d4707665e03e052ec538cba61e051a42c9016','05:23:47.335123','05:23:48.099725'],
  ['20261017000000_recurring_booking_foundation','973b455861ed0643092565a1010bda94dce06390396fe9de2eab3c47fe14ccf3','05:23:48.294181','05:23:49.728830'],
];
export const ORIGINAL_M3_LEDGER=Object.freeze(ledgerRows.map(([migration_name,checksum,started,finished])=>Object.freeze({
  migration_name,checksum,started_at:'2026-10-21T'+started+'Z',finished_at:'2026-10-21T'+finished+'Z',rolled_back_at:null,
})));
const validSha=value=>typeof value==='string'&&/^[0-9a-f]{64}$/u.test(value);

export function assertIndependentReference(runId) {
  if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u.test(runId??'') || runId===TARGET_RUN_ID)
    throw new Error('PHASE11B_REFERENCE_MUST_BE_INDEPENDENT');
}

export async function assertCheckpointEnvironment(client,trace) {
  if (trace) trace.phase='checkpoint_locale';
  const {rows}=await client.query(`SELECT datlocprovider::text AS provider,datcollate AS collation,datctype AS ctype
    FROM pg_catalog.pg_database WHERE datname=current_database()`);
  if (rows.length!==1 || rows[0].provider!=='c' || rows[0].collation!==REFERENCE_LOCALE || rows[0].ctype!==REFERENCE_LOCALE)
    throw new Error('PHASE11B_CHECKPOINT_LOCALE_MISMATCH');
  if (trace) trace.phase='checkpoint_original_ledger';
  const ledger=(await client.query(`SELECT migration_name,checksum,
      to_char(started_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS started_at,
      to_char(finished_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS finished_at,
      to_char(rolled_back_at AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS rolled_back_at
    FROM public._prisma_migrations ORDER BY started_at,migration_name`)).rows;
  if (digest(ledger)!==digest(ORIGINAL_M3_LEDGER)) throw new Error('PHASE11B_ORIGINAL_LEDGER_MISMATCH');
}

export function draftSuccessorManifest(inventory, evidenceBytes=null) {
  const records=evidenceBytes ? JSON.parse(evidenceBytes.toString('utf8').replace(/^\uFEFF/u,'')) : null;
  if (evidenceBytes && (!Array.isArray(records)||records.length!==inventory.stages.length))
    throw new Error('PHASE11B_REFERENCE_EVIDENCE_INCOMPLETE');
  const ref=records?.[0]?.referenceRunId??null;
  if (records) assertIndependentReference(ref);
  const stages=inventory.stages.map(({path,sha256},index)=>{
    if (!records) return {path,sha256,before:index===0?M3_CHECKPOINT:null,after:null};
    const row=records[index];
    if (row?.stage!=='reference' || row.status!=='PASS' || row.index!==index || row.referenceRunId!==ref
      || row.path!==path || row.sha256!==sha256 || row.before!==(index===0?M3_CHECKPOINT:records[index-1].after)
      || !validSha(row.after) || row.ledger_sha256!==digest(ORIGINAL_M3_LEDGER)
      || row.locale!==REFERENCE_LOCALE || row.metadataSha256!==CONSTRAINT_METADATA_PIN
      || ([6,9].includes(index)&&row.fixture_check!=='PASS_ROLLED_BACK')
      || ([5,6].includes(index)&&(row.m9_conflicts?.missing_v3_variant!=='0'||row.m9_conflicts?.missing_cancel_actor!=='0')))
      throw new Error('PHASE11B_REFERENCE_EVIDENCE_MISMATCH');
    return {path,sha256,before:row.before,after:row.after};
  });
  return {purpose:'PHASE11B_ISOLATED_SUCCESSOR',approved:false,runId:TARGET_RUN_ID,referenceRunId:ref,
    referenceEvidenceSha256:evidenceBytes?sha256(evidenceBytes):null,metadataSha256:CONSTRAINT_METADATA_PIN,
    locale:REFERENCE_LOCALE,baselineLedger:ORIGINAL_M3_LEDGER,stages};
}

export function assertApprovedCheckpointBasis(manifest, runId, metadataPin, inventory, evidenceBytes) {
  assertIndependentReference(manifest.referenceRunId);
  if (runId!==TARGET_RUN_ID || manifest.stages[0]?.before!==M3_CHECKPOINT || !validSha(manifest.referenceEvidenceSha256)
    || manifest.metadataSha256!==CONSTRAINT_METADATA_PIN || metadataPin!==CONSTRAINT_METADATA_PIN
    || manifest.locale!==REFERENCE_LOCALE || digest(manifest.baselineLedger??null)!==digest(ORIGINAL_M3_LEDGER)
    || digest({...manifest,approved:false})!==digest(draftSuccessorManifest(inventory,evidenceBytes)))
    throw new Error('PHASE11B_MANIFEST_CHECKPOINT_BASIS');
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const root=fileURLToPath(new URL('../../',import.meta.url));
    const evidence=process.argv[2]?readFileSync(resolve(process.argv[2])):null;
    console.log(JSON.stringify(draftSuccessorManifest(inspectPhase11bSuccessor(root),evidence),null,2));
  } catch(error) {
    console.error(error.message?.startsWith('PHASE11B_')?error.message:'PHASE11B_REFERENCE_EVIDENCE_INVALID');
    process.exitCode=1;
  }
}

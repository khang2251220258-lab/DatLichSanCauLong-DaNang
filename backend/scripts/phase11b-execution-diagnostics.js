const nodeCodes=new Set(['ECONNREFUSED','ECONNRESET','ECONNABORTED','ETIMEDOUT','EPIPE','ENETUNREACH',
  'EHOSTUNREACH','ENOENT','EACCES','EPERM','EEXIST','ENOSPC','ENOBUFS','ENOTDIR']);
const guardCategories=new Set([
  'PHASE11B_STAGE_INVALID','PHASE11B_STAGE_APPROVAL_REQUIRED','PHASE11B_CONFIGURATION_REQUIRED',
  'PHASE11B_ENCRYPTED_STORAGE_REQUIRED','PHASE11B_CLUSTER_PATH','PHASE11B_CLUSTER_REPARSE','PHASE11B_CLUSTER_MARKER',
  'PHASE11B_IDENTITY_MISMATCH','PHASE11B_MANIFEST_HASH','PHASE11B_MANIFEST_CONTRACT',
  'PHASE11B_MANIFEST_CHECKPOINT_BASIS','PHASE11B_REFERENCE_EVIDENCE_MISMATCH','PHASE11B_CHECKSUM_MISMATCH',
  'PHASE11B_CHECKPOINT_LOCALE_MISMATCH','PHASE11B_ORIGINAL_LEDGER_MISMATCH','PHASE11B_APP_CLEAN_CHECKPOINT_MISMATCH',
  'PHASE11B_APP_STAGE_APPROVAL_REQUIRED','PHASE11B_APP_TARGET_REQUIRED','PHASE11B_APP_MANIFEST_PIN_REQUIRED',
  'PHASE11B_APP_CHECKPOINT_CONFIG_REQUIRED','PHASE11B_WORKSPACE_PATH','PHASE11B_WORKSPACE_IDENTITY',
  'PHASE11B_WORKSPACE_CLIENT_PATH','PHASE11B_WORKSPACE_INPUT_MISMATCH','PHASE11B_SUCCESSOR_SCHEMA_HASH',
  'PHASE11B_APP_PRECHECK_FAILED','PHASE11B_APP_TESTS_FAILED','PHASE11B_APP_REPORT_UNAVAILABLE','PHASE11B_CHILD_FAILED',
]);
const serverCode = code => typeof code==='string'&&/^(?:0[08A]|2[2358]|3[DF]|4[02]|5[3578]|XX)[0-9A-Z]{3}$/u.test(code);
const checkpointPhases=new Set(['configuration','cluster_guard','inventory','manifest','backup_payload','manifest_basis',
  'connect','identity','begin_read_only','advisory_lock','snapshot_identity','checkpoint_locale','checkpoint_original_ledger',
  'snapshot_ledger','snapshot_tables','snapshot_catalog','snapshot_row_counts','compare_checkpoint','rollback','close']);
const checkpointCategories=new Set([...guardCategories,'PHASE11B_PHASE_FAILED','PHASE11B_AUTHENTICATION_FAILED',
  'PHASE11B_CONNECTION_OR_PROCESS_FAILED','PHASE11B_POSTGRES_QUERY_FAILED','PHASE11B_LOCAL_IO_FAILED','PHASE11B_CONNECTION_FAILED']);

export function checkpointFailureRecord(report) {
  if (report?.stage!=='check-app-clean'||report.status!=='FAIL'
    || !checkpointPhases.has(report.phase)||!checkpointCategories.has(report.category)) return null;
  return {stage:'check-app-clean',status:'FAIL',phase:report.phase,category:report.category,
    sqlstate:serverCode(report.sqlstate)?report.sqlstate:null,node_code:nodeCodes.has(report.node_code)?report.node_code:null,
    rollback:['PASS','FAIL','NOT_STARTED'].includes(report.rollback)?report.rollback:'UNKNOWN'};
}

export function executionFailure(stage,trace,error) {
  const codes=[error?.code,error?.cause?.code];
  const sqlstate=codes.find(serverCode)??null;
  const node_code=codes.find(code=>nodeCodes.has(code))??null;
  const label=typeof error?.message==='string'?error.message.split(':',1)[0]:null;
  let category='PHASE11B_PHASE_FAILED';
  if (guardCategories.has(label)) category=label;
  else if (sqlstate?.startsWith('28')) category='PHASE11B_AUTHENTICATION_FAILED';
  else if (sqlstate?.startsWith('08')||['connect','child_launch'].includes(trace.phase)&&node_code)
    category='PHASE11B_CONNECTION_OR_PROCESS_FAILED';
  else if (sqlstate) category='PHASE11B_POSTGRES_QUERY_FAILED';
  else if (node_code) category='PHASE11B_LOCAL_IO_FAILED';
  else if (trace.phase==='connect') category='PHASE11B_CONNECTION_FAILED';
  const stageLabel=['check-app-clean','prepare','run','cleanup'].includes(stage)?stage:'unknown';
  return {stage:stageLabel,status:'FAIL',phase:trace.phase,category,sqlstate,node_code,rollback:trace.rollback};
}

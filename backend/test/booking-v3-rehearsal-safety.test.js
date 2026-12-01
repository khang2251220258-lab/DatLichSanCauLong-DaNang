import test from 'node:test';
import assert from 'node:assert/strict';
import {
  EXPECTED_V3_MIGRATIONS,
  REHEARSAL_CONFIRMATION,
  REHEARSAL_LIVE_TEST_CONFIRMATION,
  assertGeneratedClientV3,
  assertLiveTestApproval,
  assertLiveRehearsalIdentity,
  assertMigrationSet,
  inspectRehearsalTarget,
  isLoopbackAddress,
  rehearsalPgConfig,
  rehearsalTarget,
  rehearsalTargetFingerprint,
} from '../scripts/booking-v3-rehearsal-safety.js';

const localUrl = 'postgresql://booking_v3_runner:fixture@127.0.0.1:5432/booking_v3_rehearsal';
const env = extra => ({
  NODE_ENV: 'development',
  BOOKING_V3_REHEARSAL_DATABASE_URL: localUrl,
  BOOKING_V3_REHEARSAL_EXPECTED_HOST: '127.0.0.1',
  BOOKING_V3_REHEARSAL_EXPECTED_DATABASE: 'booking_v3_rehearsal',
  BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID: '16949',
  BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT: rehearsalTargetFingerprint(localUrl),
  ...extra,
});

test('V3 rehearsal accepts exact loopback target without TLS or env fallback', () => {
  const target = rehearsalTarget(env({ DATABASE_URL: 'postgresql://forbidden@remote/sanCauLong' }));
  assert.equal(target.local, true);
  assert.equal(target.database, 'booking_v3_rehearsal');
  const config = rehearsalPgConfig(env());
  assert.equal(Object.hasOwn(config, 'ssl'), false);
  assert.equal(Object.hasOwn(config, 'connectionString'), false);
  assert.equal(config.options, '-c timezone=UTC');
});

test('V3 rehearsal rejects missing credential, main/system names, host and fingerprint mismatch', () => {
  assert.throws(() => rehearsalTarget(env({ BOOKING_V3_REHEARSAL_DATABASE_URL: '' })), /MISSING_REQUIRED_CONFIG/);
  assert.throws(() => rehearsalTarget(env({ BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID: '' })), /MISSING_REQUIRED_CONFIG/);
  for (const database of ['postgres', 'template0', 'template1', 'sanCauLong', 'another_test']) {
    const url = localUrl.replace('booking_v3_rehearsal', database);
    assert.throws(() => rehearsalTarget(env({
      BOOKING_V3_REHEARSAL_DATABASE_URL: url,
      BOOKING_V3_REHEARSAL_EXPECTED_DATABASE: database,
      BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT: rehearsalTargetFingerprint(url),
    })), /TARGET_INVALID/);
  }
  assert.throws(() => rehearsalTarget(env({ BOOKING_V3_REHEARSAL_EXPECTED_HOST: 'localhost' })), /TARGET_INVALID/);
  const wrongUserUrl=localUrl.replace('booking_v3_runner','other_runner');
  assert.throws(() => rehearsalTarget(env({BOOKING_V3_REHEARSAL_DATABASE_URL:wrongUserUrl,BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT:rehearsalTargetFingerprint(wrongUserUrl)})),/TARGET_INVALID/);
  assert.throws(() => rehearsalTarget(env({BOOKING_V3_REHEARSAL_EXPECTED_DATABASE_OID:'16950'})),/TARGET_INVALID/);
  const wrongPortUrl=localUrl.replace(':5432/',':5433/');
  assert.throws(() => rehearsalTarget(env({BOOKING_V3_REHEARSAL_DATABASE_URL:wrongPortUrl,BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT:rehearsalTargetFingerprint(wrongPortUrl)})),/TARGET_INVALID/);
  assert.throws(() => rehearsalTarget(env({ BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT: '0'.repeat(24) })), /FINGERPRINT_MISMATCH/);
});

test('V3 rehearsal write path requires the exact explicit approval', () => {
  assert.throws(() => rehearsalTarget(env(), { requireApproval: true }), /APPROVAL_REQUIRED/);
  assert.equal(rehearsalTarget(env({ BOOKING_V3_REHEARSAL_CONFIRM: REHEARSAL_CONFIRMATION }), { requireApproval: true }).local, true);
});

test('live integration path requires both rehearsal and live-test confirmations', () => {
  assert.throws(() => assertLiveTestApproval(env()), /LIVE_TEST_APPROVAL_REQUIRED/);
  assert.throws(() => assertLiveTestApproval(env({
    BOOKING_V3_REHEARSAL_CONFIRM: REHEARSAL_CONFIRMATION,
  })), /LIVE_TEST_APPROVAL_REQUIRED/);
  assert.equal(assertLiveTestApproval(env({
    BOOKING_V3_REHEARSAL_CONFIRM: REHEARSAL_CONFIRMATION,
    BOOKING_V3_REHEARSAL_LIVE_TEST_CONFIRM: REHEARSAL_LIVE_TEST_CONFIRMATION,
  })), true);
});

test('V3 rehearsal rejects a generated Prisma Client without the additive V3 model and fields', () => {
  const model=(name,fields)=>({name,fields:fields.map(name=>({name}))});
  const valid={datamodel:{models:[model('Booking',['transfer_claimed_at','payment_issue_reported_at','bank_bin_snapshot','transfer_reference_snapshot']),model('BankAccount',['bank_bin']),model('BookingReconciliationEvent',['id'])]}};
  assert.equal(assertGeneratedClientV3(valid),true);
  assert.throws(()=>assertGeneratedClientV3({datamodel:{models:[model('Booking',[]),model('BankAccount',[])]}}),/PRISMA_CLIENT_STALE/);
});

test('V3 local rehearsal rejects every remote target even when a CA is supplied', () => {
  const url = 'postgresql://runner:fixture@test-db.example.invalid:5432/booking_v3_rehearsal';
  const remote = env({
    BOOKING_V3_REHEARSAL_DATABASE_URL: url,
    BOOKING_V3_REHEARSAL_EXPECTED_HOST: 'test-db.example.invalid',
    BOOKING_V3_REHEARSAL_TARGET_FINGERPRINT: rehearsalTargetFingerprint(url),
  });
  assert.throws(() => rehearsalTarget(remote), /TARGET_INVALID/);
  assert.throws(() => rehearsalPgConfig({ ...remote, BOOKING_V3_REHEARSAL_CA_PATH: 'missing.crt' }), /TARGET_INVALID/);
});

test('live identity requires read-only exact database and loopback server address', () => {
  const target = rehearsalTarget(env());
  const valid = { database_name:'booking_v3_rehearsal', database_user:'booking_v3_runner', schema_name:'public', read_only:'on', server_address:'127.0.0.1', server_port:5432, database_oid:'16949' };
  assert.equal(assertLiveRehearsalIdentity(target, valid).databaseOid, '16949');
  for (const server_address of [
    '127.0.0.1',
    '127.0.0.1/32',
    '::1',
    '::1/128',
    '::ffff:127.0.0.1',
    '::ffff:127.0.0.1/128',
  ]) {
    assert.equal(assertLiveRehearsalIdentity(target, { ...valid, server_address }).serverAddress, server_address);
  }
  assert.equal(isLoopbackAddress(' ::FFFF:127.0.0.1/128 '), true);
  for (const address of [
    '127.0.0.1/31',
    '127.0.0.0/8',
    '127.0.0.2',
    '::1/64',
    '::/0',
    '::ffff:127.0.0.1/120',
    '::ffff:192.168.1.10/128',
    '10.0.0.4/32',
    '192.168.1.10/32',
  ]) assert.equal(isLoopbackAddress(address), false, address);
  assert.throws(() => assertLiveRehearsalIdentity(target, { ...valid, database_name:'postgres' }), /DATABASE_NAME_MISMATCH/);
  assert.throws(
    () => assertLiveRehearsalIdentity(target, { ...valid, server_address:'10.0.0.4' }),
    error => error.message === 'BOOKING_V3_REHEARSAL_LOOPBACK_ADDRESS_MISMATCH'
      && error.safeDiagnostic.field === 'inet_server_addr'
      && error.safeDiagnostic.address === '10.0.0.4',
  );
  assert.throws(() => assertLiveRehearsalIdentity(target, { ...valid, database_oid:'16950' }), /DATABASE_OID_MISMATCH/);
  assert.throws(() => assertLiveRehearsalIdentity(target, { ...valid, database_user:'another_role' }), /DATABASE_USER_MISMATCH/);
  assert.throws(() => assertLiveRehearsalIdentity(target, { ...valid, read_only:'off' }), /READ_ONLY_NOT_ENFORCED/);
});

test('live inspection is explicitly read-only and always rolls back', async () => {
  const calls = [];
  const client = { async query(sql) {
    calls.push(sql);
    if (sql.includes('SELECT current_database')) return { rows:[{ database_name:'booking_v3_rehearsal', database_user:'booking_v3_runner', schema_name:'public', read_only:'on', server_address:'::1', server_port:5432, database_oid:'16949' }] };
    return { rows:[] };
  } };
  await inspectRehearsalTarget(client, rehearsalTarget(env()));
  assert.match(calls[0], /READ ONLY/);
  assert.equal(calls.at(-1), 'ROLLBACK');
});

test('migration verification requires the exact ordered Booking V3 migration set', () => {
  const rows = EXPECTED_V3_MIGRATIONS.map(migration_name => ({ migration_name, finished_at:new Date(), rolled_back_at:null }));
  assert.equal(assertMigrationSet(rows), true);
  assert.throws(() => assertMigrationSet(rows.slice(0, 3)), /MIGRATION_MISMATCH/);
  assert.throws(() => assertMigrationSet([...rows].reverse()), /MIGRATION_MISMATCH/);
  assert.throws(() => assertMigrationSet(rows.map((row,index) => index === 4 ? { ...row, finished_at:null } : row)), /MIGRATION_MISMATCH/);
});

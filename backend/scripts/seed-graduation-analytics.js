import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { priceSlots, validateTime } from '../src/modules/bookings/rules.js';
import { expandRecurrence } from '../src/modules/facilities/recurring/recurrence.js';

const project = 'wpmwlmmyllivahwuhpmv';
const host = `db.${project}.supabase.co`;
const batch = 'graduation-analytics-future-v1';
const day = 86400000;
const localDate = date => new Date(+date + 7 * 3600000).toISOString().slice(0, 10);
const clockTime = time => new Date('1970-01-01T' + time + 'Z');
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const reservedCourts = new Set(['892', '893']);
const owners = ['298', '299', '639'];

function uuid(key) {
  const hex = digest([project, batch, key]);
  return `${hex.slice(0,8)}-${hex.slice(8,12)}-4${hex.slice(13,16)}-8${hex.slice(17,20)}-${hex.slice(20,32)}`;
}

function makeRandom(seed) {
  let state = parseInt(digest([batch, seed]).slice(0,8),16) || 1;
  return n => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
    return (state >>> 0) % n;
  };
}

function shuffled(values, random) {
  const result = [...values];
  for (let i = result.length - 1; i > 0; i--) {
    const j = random(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function buildManifest(snapshot, anchor) {
  const now = new Date(snapshot.now);
  if (!Number.isFinite(+now) || localDate(now) !== anchor) throw Error('ANCHOR_MUST_MATCH_HO_CHI_MINH_DB_DAY');
  const origin = new Date(`${anchor}T00:00:00.000+07:00`);
  const facilities = snapshot.facilities;
  if (snapshot.collision || (snapshot.ledger !== null && snapshot.ledger !== 14) || facilities.length !== 50 ||
      facilities.reduce((sum, f) => sum + f.courts.length, 0) !== 173 ||
      facilities.some((f, i) => f.external_key !== `DEMO-FAC-${String(i + 1).padStart(3, '0')}` ||
        f.owner_id !== owners[Math.floor(i / 17)] || !f.terms || !f.revision || !/^\+?\d{8,15}$/.test(f.phone))) {
    throw Error('SOURCE_SCOPE_MISMATCH');
  }

  const random = makeRandom(anchor);
  const customers = Array.from({length:282}, (_, i) => ({
    email: `${batch}-${String(i + 1).padStart(4, '0')}@booking.invalid`,
    full_name: `Khach mo phong do an ${String(i + 1).padStart(4, '0')}`,
  }));
  const bookings = [], series = [];
  const occupied = new Set();
  const customerDays = new Set();
  const timestamps = [18, 19, 20, 17, 7, 9, 10, 14, 16].map(hour => `${String(hour).padStart(2,'0')}:00`);

  function place(f, status, customer, count, key) {
    const hours = {opening_time:clockTime(f.opening_time),closing_time:clockTime(f.closing_time)};
    const rules = f.rules.map(r => ({...r,start_time:clockTime(r.start_time),end_time:clockTime(r.end_time)}));
    const active = status === 'CONFIRMED' || status === 'PENDING_CONFIRMATION';
    const orderedCourts = shuffled(f.courts.filter(c => !active || !reservedCourts.has(c.id)), random);
    const offsets = Array.from({length: count === 3 ? 15 : 29}, (_,i) => i + 1);
    for (const offset of shuffled(offsets, random)) {
      const firstDate = localDate(new Date(+origin + offset * day));
      const lastDate = localDate(new Date(+origin + (offset + 7 * (count - 1)) * day));
      const weekday = new Date(`${firstDate}T00:00Z`).getUTCDay() || 7;
      for (const start of shuffled(timestamps, random)) {
        const end = `${String(Number(start.slice(0,2)) + 1).padStart(2,'0')}:00`;
        const periods = expandRecurrence({weekday,start_date:firstDate,end_date:lastDate,start_time:start,end_time:end});
        if (periods.length !== count || periods.some(p => customerDays.has(`${customer}:${localDate(p.start_at)}`))) continue;
        const court = orderedCourts.find(c => periods.every(p => {
          const startMs = +p.start_at, endMs = +p.end_at;
          return !snapshot.busy.some(row => row.court_id === c.id && +new Date(row.start_at) < endMs && +new Date(row.end_at) > startMs)
            && !occupied.has(`${c.id}:${startMs}`) && !occupied.has(`${c.id}:${startMs + 1800000}`);
        }));
        if (!court) continue;
        const seriesUuid = count === 3 ? uuid(`series:${key}`) : null;
        const rows = periods.map((p,i) => {
          validateTime(p, hours, now);
          const priced = priceSlots(p, rules, {totalOnly:true});
          return {...p, ...priced, status, customer, court_id:court.id, facility_id:f.id, owner_id:f.owner_id,
            request_id:uuid(`booking:${key}:${i}`), series_request_id:seriesUuid};
        });
        for (const r of rows) {
          customerDays.add(`${customer}:${localDate(r.start_at)}`);
          for (const slot of r.slots) occupied.add(`${court.id}:${+slot.start_at}`);
          bookings.push(r);
        }
        if (seriesUuid) series.push({request_id:seriesUuid, customer, status, court_id:court.id, facility_id:f.id,
          weekday, start_time:start, end_time:end, starts_on:firstDate, ends_on:lastDate, occurrence_count:count,
          total_amount:String(rows.reduce((sum,b) => sum + BigInt(b.total_amount), 0n))});
        return;
      }
    }
    throw Error(`NO_SAFE_ASSIGNMENT:${f.external_key}:${key}`);
  }

  for (const [i,f] of facilities.entries()) {
    place(f, i === 0 ? 'CANCELLED' : 'CONFIRMED', 20 + i, 3, `series-${i}`);
  }
  const statuses = shuffled([
    ...Array(503).fill('CONFIRMED'), ...Array(210).fill('CANCELLED'),
    ...Array(100).fill('REJECTED'), ...Array(20).fill('PENDING_CONFIRMATION'),
  ], random);
  let pending = 0;
  for (const [i,f] of facilities.entries()) {
    for (let j = 0; j < 17; j++) {
      const index = i * 17 + j;
      const status = i === 0 ? 'CANCELLED' : statuses[index - 17];
      const customer = status === 'PENDING_CONFIRMATION' ? pending++ : 20 + index % 262;
      place(f,status,customer,1,`single-${index}`);
    }
  }

  const counts = {customers:customers.length,bookings:bookings.length,series:series.length,slots:0,locks:0};
  const distribution = {};
  for (const record of bookings) {
    counts.slots += record.slots.length;
    if (['CONFIRMED','PENDING_CONFIRMATION'].includes(record.status)) counts.locks += record.slots.length;
    for (const [kind, key] of Object.entries({status:record.status,owner:record.owner_id,facility:record.facility_id,
      court:record.court_id,month:localDate(record.start_at).slice(0,7),type:record.series_request_id?'recurring':'one_time'})) {
      distribution[kind] ??= {};
      const item = distribution[kind][key] ??= {count:0,value:'0',confirmed:0,confirmed_value:'0'};
      item.count++;
      item.value = String(BigInt(item.value) + BigInt(record.total_amount));
      if (record.status === 'CONFIRMED') {
        item.confirmed++;
        item.confirmed_value = String(BigInt(item.confirmed_value) + BigInt(record.total_amount));
      }
    }
  }
  return {batch, project, anchor, provenance:'SYNTHETIC_GRADUATION_DEMO',
    source_sha256:digest({facilities,busy:snapshot.busy,ledger:snapshot.ledger}),
    ledger_count: snapshot.ledger, approved_for_hosted: false, counts, distribution, customers, series, bookings};
}

async function readSnapshot(client, ownsTransaction = true) {
  if (ownsTransaction) await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await client.query("SET LOCAL statement_timeout = '15s'");
    const {rows:[access]} = await client.query(`SELECT has_table_privilege('public._prisma_migrations','SELECT') AS ledger`);
    const ledger = access.ledger ? (await client.query(`SELECT count(*)::int AS n FROM public._prisma_migrations
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL`)).rows[0].n : null;
    const {rows:[snapshot]} = await client.query(`
      SELECT now() AS now,
       (SELECT EXISTS(SELECT 1 FROM public.users WHERE email_normalized LIKE '${batch}-%@booking.invalid')) AS collision,
       (SELECT jsonb_agg(q ORDER BY q.external_key) FROM (
         SELECT f.id::text, f.owner_id::text, f.external_key, f.name, f.address, f.phone, f.zalo_contact, f.opening_time, f.closing_time,
         f.booking_terms_text AS terms, f.booking_terms_revision AS revision,
         (SELECT jsonb_agg(jsonb_build_object('id',c.id::text,'name',c.name) ORDER BY c.id) FROM public.courts c
            WHERE c.facility_id=f.id AND c.status='ACTIVE') AS courts,
         (SELECT jsonb_agg(jsonb_build_object('start_time',p.start_time,'end_time',p.end_time,'hourly_rate',p.hourly_rate::text) ORDER BY p.id)
            FROM public.price_rules p WHERE p.facility_id=f.id) AS rules
         FROM public.facilities f JOIN public.users u ON u.id=f.owner_id AND u.status='ACTIVE' AND u.role='OWNER'
         WHERE f.status='ACTIVE' AND f.booking_eligibility='BOOKABLE' AND f.data_classification='SYNTHETIC_GRADUATION_DEMO'
       ) q) AS facilities,
       (SELECT coalesce(jsonb_agg(q ORDER BY q.court_id,q.start_at,q.end_at),'[]'::jsonb) FROM (
          SELECT court_id::text, start_at, end_at FROM public.court_blocks WHERE end_at>now()
          UNION SELECT court_id::text,start_at,start_at+interval '30 minutes' FROM public.court_slot_locks WHERE start_at>=now()
          UNION SELECT court_id::text,start_at,end_at FROM public.bookings
            WHERE status IN ('CONFIRMED','PENDING_CONFIRMATION','PENDING_PAYMENT','PAYMENT_ISSUE') AND end_at>now()
       ) q) AS busy
    `);
    return {...snapshot,ledger};
  } finally { if (ownsTransaction) await client.query('ROLLBACK'); }
}

async function dryRun(args) {
  if (args.length !== 3 || args[0] !== '--dry-run') throw Error('DRY_RUN_ONLY');
  if (!process.env.PGPASSWORD) throw Error('SECURE_DATABASE_CREDENTIAL_REQUIRED');
  const ssl = {ca:readFileSync(new URL('../certs/supabase-singapore-ca.crt',import.meta.url)), rejectUnauthorized:true, servername:host};
  const client = new pg.Client({host, port:5432, database:'postgres', user:'booking_runtime',
    password:process.env.PGPASSWORD, ssl, connectionTimeoutMillis:12000});
  try {
    try { await client.connect(); } catch (error) {
      throw Object.assign(new Error('DRY_RUN_CONNECTION_FAILED'), {code: error.code});
    }
    const manifest = buildManifest(await readSnapshot(client),args[1]);
    const bytes = JSON.stringify(manifest) + '\n';
    writeFileSync(args[2],bytes,{flag:'wx'});
    console.log(JSON.stringify({project,counts:manifest.counts,sha256:createHash('sha256').update(bytes).digest('hex')}));
  } finally {await client.end();}
}


async function insertRows(client, table, rows, returning = '') {
  const columns = Object.keys(rows[0]).join(',');
  const result = await client.query(
    'INSERT INTO public.' + table + ' (' + columns + ') SELECT ' + columns +
    ' FROM jsonb_populate_recordset(NULL::public.' + table + ', $1::jsonb) ' + returning,
    [JSON.stringify(rows)]);
  if (result.rowCount !== rows.length) throw Error('ISOLATED_INSERT_COUNT_MISMATCH');
  return result.rows;
}

function snapshotFields(facility, court, requestId, total, now) {
  return {
    court_id:court.id, booking_contract:'TERMS_V2', booking_flow_version:3,
    booking_flow_variant:'DIRECT_OWNER_CONTACT', create_request_id:requestId,
    status:'PENDING_CONFIRMATION', accepted_terms_text:facility.terms,
    accepted_terms_revision:facility.revision, total_amount:total,
    facility_name_snapshot:facility.name, facility_address_snapshot:facility.address,
    facility_phone_snapshot:facility.phone, facility_zalo_snapshot:facility.zalo_contact,
    court_name_snapshot:court.name, created_at:now, updated_at:now,
  };
}

async function settleRows(client, table, stages) {
  const reasons = { CANCELLED:'Khach doi ke hoach (mo phong do an).', REJECTED:'Khong the phuc vu (mo phong do an).' };
  for (const status of ['CONFIRMED','CANCELLED','REJECTED']) {
    const groups = Map.groupBy(stages.filter(row => row.status === status), row => row.ownerId);
    for (const [ownerId, rows] of groups) {
      const ids = rows.map(row => row.id);
      const fields = status === 'CONFIRMED' ? 'confirmed_at=clock_timestamp(),confirmed_by_user_id=$3'
        : status === 'CANCELLED' ? "cancelled_at=clock_timestamp(),cancelled_by='CUSTOMER',cancellation_reason=$3"
        : 'rejected_at=clock_timestamp(),rejection_reason=$3';
      const changed = await client.query(
        'UPDATE public.'+table+' SET status=$2,updated_at=clock_timestamp(),'+fields+
        " WHERE id=ANY($1::bigint[]) AND status='PENDING_CONFIRMATION'",
        [ids,status,reasons[status] ?? ownerId]);
      if (changed.rowCount !== ids.length) throw Error('ISOLATED_TRANSITION_COUNT_MISMATCH');
    }
  }
}


const hostedManifestHash = 'f8f081e65cc0a27fef808b74a7d837754794c32853e239d15bd5fb049b3597cd';
const hostedArchiveHash = '0a73a68f76648a567520782e7ac228ac763ea94da23d8a640fa0372aad9c96c4';
const hostedBaselineHash = 'e5e98f929acb28e717c29e05d504d43713fb72b422737176d4372e38c583ef5c';
const hostedApproval = 'I_APPROVE_GRADUATION_' + hostedManifestHash;

async function assertHostedBaseline(client, lock) {
  await client.query("SET LOCAL TIME ZONE 'UTC'");
  await client.query("SET LOCAL lock_timeout = '5s'");
  const {rows:tables} = await client.query("SELECT tablename AS name FROM pg_tables WHERE schemaname='public' ORDER BY tablename");
  if (tables.length !== 28 || tables.some(({name}) => !/^[a-z_][a-z_0-9]*$/.test(name))) throw Error('HOSTED_TABLE_SCOPE_MISMATCH');
  const relations = tables.map(({name}) => 'public."' + name + '"');
  if (lock) await client.query('LOCK TABLE ' + relations.join(',') + ' IN SHARE ROW EXCLUSIVE MODE');
  const fingerprints = tables.map(({name}, i) =>
    "SELECT '" + name + "' AS table_name, encode(sha256(convert_to(coalesce(string_agg(row_data,chr(10) ORDER BY row_data),''),'UTF8')),'hex') AS digest FROM (SELECT to_jsonb(t)::text AS row_data FROM " +
    relations[i] + ' AS t) d');
  const {rows:[state]} = await client.query(
    "SELECT encode(sha256(convert_to(string_agg(table_name || ':' || digest,chr(10) ORDER BY table_name),'UTF8')),'hex') AS digest FROM (" +
    fingerprints.join(' UNION ALL ') + ') f');
  if (state.digest !== hostedBaselineHash) throw Error('HOSTED_BACKUP_STATE_DRIFT');
}

async function executeSeed(args) {
  const hosted = ['--verify-hosted', '--apply-hosted'].includes(args[0]);
  const commit = args[0] === '--commit-isolated' || args[0] === '--apply-hosted';
  if (hosted && (args.length !== (commit ? 5 : 4) || args[3] !== hostedManifestHash ||
      (commit && args[4] !== hostedApproval))) throw Error('HOSTED_APPROVAL_OR_MANIFEST_REJECTED');
  if (!hosted && (args.length !== (commit ? 5 : 4) || !process.env.PGPASSWORD || !/^\d{5}$/.test(args[1]) ||
      Number(args[1]) < 55000 || Number(args[1]) > 55999 ||
      [55432,55433,55434].includes(Number(args[1])))) throw Error('ISOLATED_TARGET_REJECTED');
  if (hosted && createHash('sha256').update(readFileSync(args[1])).digest('hex') !== hostedArchiveHash) throw Error('HOSTED_ARCHIVE_HASH_MISMATCH');
  if (!process.env.PGPASSWORD) throw Error('SECURE_DATABASE_CREDENTIAL_REQUIRED');
  const bytes = readFileSync(args[2]);
  if (createHash('sha256').update(bytes).digest('hex') !== args[3]) throw Error('ISOLATED_MANIFEST_HASH_MISMATCH');
  const manifest = JSON.parse(bytes);
  const database = hosted ? 'postgres' : 'graduation_analytics_isolated';
  const client = new pg.Client({
    host:hosted ? host : '127.0.0.1', port:hosted ? 5432 : Number(args[1]), database, user:database,
    password:process.env.PGPASSWORD, connectionTimeoutMillis:12000,
    ssl:hosted ? {ca:readFileSync(new URL('../certs/supabase-singapore-ca.crt',import.meta.url)),rejectUnauthorized:true,servername:host} : false,
  });
  try {
    await client.connect();
    await client.query(hosted ? (commit ? 'BEGIN ISOLATION LEVEL READ COMMITTED' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY') : 'BEGIN ISOLATION LEVEL SERIALIZABLE');
    try {
      const {rows:[identity]} = await client.query("SELECT current_database() AS db,current_user AS role,host(inet_server_addr()) AS addr,current_setting('data_directory') AS data_directory,(SELECT ssl FROM pg_stat_ssl WHERE pid=pg_backend_pid()) AS tls");
      if (hosted && (identity.db !== database || identity.role !== database || identity.tls !== true)) throw Error('HOSTED_TARGET_REJECTED');
      if (!hosted && (identity.db !== database || identity.role !== database || identity.addr !== '127.0.0.1')) throw Error('ISOLATED_TARGET_REJECTED');
      if (!hosted && commit && (resolve(identity.data_directory) !== resolve(args[4]) || !/graduation-isolated-[a-f0-9]{32}[\\/]data$/i.test(args[4]))) throw Error('ISOLATED_DATA_DIRECTORY_REJECTED');
      await client.query("SET LOCAL statement_timeout='30s'");
      if (hosted) await assertHostedBaseline(client,commit);
      const snapshot = await readSnapshot(client,false);
      if (snapshot.ledger !== 14) throw Error('ISOLATED_LEDGER_MISMATCH');
      const generated = buildManifest({...snapshot,ledger:manifest.ledger_count},manifest.anchor);
      if (JSON.stringify(generated) !== JSON.stringify(manifest)) throw Error('ISOLATED_SNAPSHOT_OR_PLAN_MISMATCH');
      if (hosted && !commit) {
        await client.query('ROLLBACK');
        console.log(JSON.stringify({status:'HOSTED_READ_ONLY_PREFLIGHT_PASS',manifest:hostedManifestHash}));
        return;
      }
      const now = snapshot.now;
      const customerRows = await insertRows(client,'users',manifest.customers.map(customer => ({
        ...customer,email_normalized:customer.email,role:'CUSTOMER',status:'ACTIVE',created_at:now,updated_at:now,
      })),'RETURNING id::text,email');
      const customers = new Map(customerRows.map(row => [row.email,row.id]));
      const facilityById = new Map(snapshot.facilities.map(f => [f.id,f]));
      const base = row => {
        const f = facilityById.get(row.facility_id), court = f.courts.find(c => c.id === row.court_id);
        return {
          ...snapshotFields(f,court,row.request_id,row.total_amount,now),
          customer_id:customers.get(manifest.customers[row.customer].email),
        };
      };
      const seriesRows = await insertRows(client,'booking_series',manifest.series.map(row => ({
        ...base(row),facility_id:row.facility_id,weekday:row.weekday,start_time:row.start_time,end_time:row.end_time,
        starts_on:row.starts_on,ends_on:row.ends_on,occurrence_count:row.occurrence_count,
      })),'RETURNING id::text,create_request_id');
      const seriesIds = new Map(seriesRows.map(row => [row.create_request_id,row.id]));
      const bookingRows = await insertRows(client,'bookings',manifest.bookings.map(row => ({
        ...base(row),booking_series_id:seriesIds.get(row.series_request_id) ?? null,start_at:row.start_at,end_at:row.end_at,
      })),'RETURNING id::text,create_request_id');
      const bookingIds = new Map(bookingRows.map(row => [row.create_request_id,row.id]));
      const slots = await insertRows(client,'booking_slots',manifest.bookings.flatMap(row => row.slots.map(slot => ({
        ...slot,booking_id:bookingIds.get(row.request_id),created_at:now,updated_at:now,
      }))),'RETURNING id::text,booking_id::text,start_at');
      const bookings = new Map(manifest.bookings.map(row => [bookingIds.get(row.request_id),row]));
      await settleRows(client,'booking_series',manifest.series.map(row => ({
        id:seriesIds.get(row.request_id),status:row.status,ownerId:facilityById.get(row.facility_id).owner_id,
      })));
      await settleRows(client,'bookings',manifest.bookings.map(row => ({
        id:bookingIds.get(row.request_id),status:row.status,ownerId:row.owner_id,
      })));
      await client.query("UPDATE public.bookings SET updated_at=clock_timestamp() WHERE id=ANY($1::bigint[]) AND status='PENDING_CONFIRMATION'", [[...bookings.keys()]]);
      await insertRows(client,'court_slot_locks',slots.flatMap(slot => {
        const row = bookings.get(slot.booking_id);
        return ['CONFIRMED','PENDING_CONFIRMATION'].includes(row.status) ? [{
          court_id:row.court_id,booking_slot_id:slot.id,start_at:slot.start_at,created_at:now,updated_at:now,
        }] : [];
      }));
      const ids = [...bookings.keys()];
      const {rows:[checks]} = await client.query(`
        WITH scoped AS (SELECT * FROM public.bookings WHERE id=ANY($1::bigint[])),
        per_booking AS (
          SELECT b.id, count(s.id) AS slots, count(l.booking_slot_id) AS locks, sum(s.slot_amount) AS amount,
            bool_and(l.booking_slot_id IS NULL OR (l.court_id=b.court_id AND l.start_at=s.start_at)) AS lock_matches
          FROM scoped b JOIN public.booking_slots s ON s.booking_id=b.id
          LEFT JOIN public.court_slot_locks l ON l.booking_slot_id=s.id GROUP BY b.id
        )
        SELECT count(*)::int AS checked, sum(p.slots)::int AS slots, sum(p.locks)::int AS locks,
          count(*) FILTER (WHERE p.slots<>2 OR p.amount<>b.total_amount OR NOT p.lock_matches
            OR p.locks<>CASE WHEN b.status IN ('CONFIRMED','PENDING_CONFIRMATION') THEN 2 ELSE 0 END
            OR b.terms_accepted_at>=b.start_at OR b.terms_accepted_at>b.updated_at
            OR b.deposit_amount IS NOT NULL OR b.remaining_amount IS NOT NULL
            OR (b.court_id IN (892,893) AND p.locks>0))::int AS failures
        FROM scoped b JOIN per_booking p ON p.id=b.id
      `,[ids]);
      if (checks.checked!==manifest.counts.bookings || checks.slots!==manifest.counts.slots ||
          checks.locks!==manifest.counts.locks || checks.failures!==0) throw Error('ISOLATED_INTEGRITY_FAILED');
      if (commit) {
        await client.query('COMMIT');
        console.log(JSON.stringify({status:hosted?'HOSTED_COMMIT_PASS':'ISOLATED_COMMIT_PASS',checks}));
        return;
      }
      await client.query('ROLLBACK');
      const {rows:[remaining]} = await client.query(`SELECT count(*)::int n FROM public.users WHERE email_normalized=ANY($1::text[])`,
        [manifest.customers.map(row=>row.email)]);
      if (remaining.n!==0) throw Error('ISOLATED_ROLLBACK_FAILED');
      console.log(JSON.stringify({status:'ISOLATED_INSERT_AND_ROLLBACK_PASS',checks}));
    } catch (error) {
      await client.query('ROLLBACK').catch(()=>{});
      throw error;
    }
  } finally { await client.end(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  (['--rehearse-isolated','--commit-isolated','--verify-hosted','--apply-hosted'].includes(args[0]) ? executeSeed(args) : dryRun(args)).catch(error => {
    const safe = /^(ANCHOR_|SOURCE_SCOPE|NO_SAFE_|HOSTED_|ISOLATED_|DRY_RUN_|SECURE_DATABASE_)/.test(error.message) ? error.message : 'DRY_RUN_BLOCKED';
    const transportCode = ['ETIMEDOUT','ECONNREFUSED','EHOSTUNREACH','ENETUNREACH','ENOTFOUND','EAI_AGAIN','EEXIST','ERR_TLS_CERT_ALTNAME_INVALID'].includes(error.code) ? error.code : null;
    console.error(JSON.stringify({code:safe,transportCode,sqlstate:/^[A-Z0-9]{5}$/.test(error.code ?? '')?error.code:null}));
    process.exitCode = 1;
  });
}

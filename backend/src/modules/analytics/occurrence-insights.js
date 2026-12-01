import { Prisma } from '@prisma/client';
import { AuthError } from '../auth/errors.js';

const graduationKeys = Array.from({length:50}, (_, i) => `DEMO-FAC-${String(i + 1).padStart(3, '0')}`);

export const eligibleAnalyticsFacility = (graduationDemoAnalytics = false) => Prisma.sql`
  AND coalesce(to_jsonb(f)->>'booking_eligibility','') <> 'PREVIEW_ONLY'
  AND (coalesce(to_jsonb(f)->>'data_classification','') <> 'SYNTHETIC_GRADUATION_DEMO'
    ${graduationDemoAnalytics ? Prisma.sql`OR (
      f.status = 'ACTIVE' AND to_jsonb(f)->>'booking_eligibility' = 'BOOKABLE'
      AND to_jsonb(f)->>'external_key' IN (${Prisma.join(graduationKeys)})
    )` : Prisma.empty})`;

export function occurrenceInsightsSql(ownerId,{from,to,facility_id,court_id}, {exclusiveRoles=false,graduationDemoAnalytics=false} = {}) {
  const eligibility = exclusiveRoles ? eligibleAnalyticsFacility(graduationDemoAnalytics) : Prisma.empty;
  const clauses = ownerId === null
    ? eligibleAnalyticsFacility(graduationDemoAnalytics)
    : Prisma.sql`AND f.owner_id = ${ownerId} ${eligibility}
        ${facility_id ? Prisma.sql`AND f.id = ${facility_id}` : Prisma.empty}
        ${court_id ? Prisma.sql`AND c.id = ${court_id}` : Prisma.empty}`;
  return Prisma.sql`
    WITH p AS (
      SELECT ${from}::date AS first_day, ${to}::date AS last_day,
        ${from}::date - (${to}::date - ${from}::date + 1) AS previous_day
    ), scoped_courts AS MATERIALIZED (
      SELECT c.id, c.name, c.status, f.id AS facility_id, f.name AS facility_name, f.status AS facility_status, f.district
      FROM courts c JOIN facilities f ON f.id=c.facility_id WHERE TRUE ${clauses}
    ), facts AS MATERIALIZED (
      SELECT b.id, b.status, b.customer_id, b.booking_series_id IS NOT NULL AS recurring,
        b.total_amount, sc.facility_id, sc.facility_name, sc.id AS court_id, sc.name AS court_name, sc.district,
        timezone('Asia/Ho_Chi_Minh', b.start_at) AS local_start,
        b.start_at >= (p.first_day::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh') AS current_period
      FROM bookings b JOIN scoped_courts sc ON sc.id=b.court_id CROSS JOIN p
      WHERE b.start_at >= (p.previous_day::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
        AND b.start_at < ((p.last_day+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
    ), metrics AS (
      SELECT current_period, count(*)::int AS occurrences, count(*) FILTER (WHERE recurring)::int AS recurring,
        count(*) FILTER (WHERE NOT recurring)::int AS one_time, count(*) FILTER (WHERE status='CANCELLED')::int AS cancelled,
        count(DISTINCT customer_id)::int AS customers, sum(total_amount)::text AS booking_value,
        coalesce(sum(total_amount) FILTER (WHERE status='COMPLETED'),0)::text AS completed_value
      FROM facts GROUP BY current_period
    ), dimensions AS (
      SELECT 'status' AS kind, status AS label, count(*)::int AS count FROM facts WHERE current_period GROUP BY status
      UNION ALL SELECT 'date', to_char(local_start,'YYYY-MM-DD'), count(*)::int FROM facts WHERE current_period GROUP BY 2
      UNION ALL SELECT 'hour', to_char(local_start,'HH24'), count(*)::int FROM facts WHERE current_period AND status IN ('CONFIRMED','COMPLETED') GROUP BY 2
      UNION ALL SELECT 'weekday', extract(isodow FROM local_start)::text, count(*)::int FROM facts WHERE current_period AND status IN ('CONFIRMED','COMPLETED') GROUP BY 2
      UNION ALL SELECT 'facility', facility_id::text || ' · ' || facility_name, count(*)::int FROM facts WHERE current_period GROUP BY 2
      UNION ALL SELECT 'court', court_id::text || ' · ' || court_name, count(*)::int FROM facts WHERE current_period GROUP BY 2
      UNION ALL SELECT 'area', district, count(*)::int FROM facts WHERE current_period AND district IS NOT NULL AND btrim(district)<>'' GROUP BY 2
    ), ranked AS (
      SELECT *, row_number() OVER (PARTITION BY kind ORDER BY count DESC,label) AS rank FROM dimensions
    )
    SELECT
      (${facility_id ?? null}::bigint IS NULL OR EXISTS(SELECT 1 FROM scoped_courts) OR
        (${court_id ?? null}::bigint IS NULL AND EXISTS(SELECT 1 FROM facilities f WHERE f.id=${facility_id ?? null} AND f.owner_id=${ownerId} ${eligibility}))) AND
      (${court_id ?? null}::bigint IS NULL OR EXISTS(SELECT 1 FROM scoped_courts)) AS scope_valid,
      to_char(p.previous_day,'YYYY-MM-DD') AS previous_from,
      to_char(p.first_day-1,'YYYY-MM-DD') AS previous_to,
      clock_timestamp() AS server_time,
      (SELECT to_jsonb(m)-'current_period' FROM metrics m WHERE current_period) AS current,
      (SELECT to_jsonb(m)-'current_period' FROM metrics m WHERE NOT current_period) AS previous,
      (SELECT count(DISTINCT f.customer_id)::int FROM facts f WHERE f.current_period AND EXISTS (
        SELECT 1 FROM bookings historic JOIN scoped_courts sc ON sc.id=historic.court_id
        WHERE historic.customer_id=f.customer_id AND historic.start_at < (p.first_day::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
      )) AS returning_customers,
      coalesce((SELECT jsonb_agg(jsonb_build_object('kind',kind,'label',label,'count',count) ORDER BY kind,label)
        FROM ranked WHERE kind IN ('date','hour','weekday','status') OR rank<=20),'[]'::jsonb) AS groups
    FROM p`;
}

export function adminInventorySql({from,to}, {graduationDemoAnalytics=false} = {}) {
  return Prisma.sql`
    WITH eligible AS (
      SELECT f.id,f.status FROM facilities f
      WHERE TRUE ${eligibleAnalyticsFacility(graduationDemoAnalytics)}
    ), dimensions AS (
      SELECT 'account' AS kind, role || ' · ' || status AS label,count(*)::int AS count FROM users GROUP BY 2
      UNION ALL SELECT 'facility_status',status,count(*)::int FROM eligible GROUP BY status
      UNION ALL SELECT 'court_status',c.status,count(*)::int FROM courts c JOIN eligible f ON f.id=c.facility_id GROUP BY c.status
      UNION ALL SELECT 'registration',to_char(timezone('Asia/Ho_Chi_Minh',created_at),'YYYY-MM-DD'),count(*)::int FROM users
        WHERE created_at >= (${from}::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
          AND created_at < ((${to}::date+1)::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh') GROUP BY 2
      UNION ALL SELECT 'registration_previous','Previous period',count(*)::int FROM users
        WHERE created_at >= ((${from}::date - (${to}::date - ${from}::date + 1))::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
          AND created_at < (${from}::date::timestamp AT TIME ZONE 'Asia/Ho_Chi_Minh')
    )
    SELECT coalesce(jsonb_agg(jsonb_build_object('kind',kind,'label',label,'count',count) ORDER BY kind,label),'[]'::jsonb) AS groups
    FROM dimensions`;
}

const empty = {occurrences:0,recurring:0,one_time:0,cancelled:0,customers:0,booking_value:'0',completed_value:'0'};
export function summarizePeriod(row) {
  const value = row ?? empty;
  return {...value,cancellation_rate:value.occurrences ? Math.round(value.cancelled*10000/value.occurrences)/100 : null};
}

export function createOccurrenceInsightsService(db,{exclusiveRoles=false,graduationDemoAnalytics=false}={}) {
  return async (actor,input,admin=false) => db.$transaction(async tx=>{
    const session = await tx.authSession.findUnique({where:{id:actor.id},select:{user_id:true,revoked_at:true,expires_at:true,
      user:{select:{role:true,status:true,ownerProfile:{select:{user_id:true}}}}}});
    const [{now}] = await tx.$queryRaw`SELECT clock_timestamp() AS now`;
    if (!session || session.user_id!==BigInt(actor.user.id) || session.revoked_at || session.expires_at<=now || session.user.status!=='ACTIVE')
      throw new AuthError(401,'SESSION_EXPIRED','Phiên đăng nhập không hợp lệ.');
    const user=session.user;
    const allowed=admin ? user.role==='ADMIN' : exclusiveRoles ? user.role==='OWNER' : user.role==='CUSTOMER' && user.ownerProfile;
    if (!allowed) throw new AuthError(403,'FORBIDDEN','Không có quyền xem thống kê.');
    const [facts]=await tx.$queryRaw(occurrenceInsightsSql(admin?null:session.user_id,input,{exclusiveRoles,graduationDemoAnalytics}));
    if (!facts?.scope_valid) throw new AuthError(404,'RESOURCE_NOT_FOUND','Không tìm thấy cơ sở hoặc sân.');
    const inventory=admin ? (await tx.$queryRaw(adminInventorySql(input,{graduationDemoAnalytics})))[0].groups : [];
    return {data:{current:summarizePeriod(facts.current),previous:summarizePeriod(facts.previous),
      previous_from:facts.previous_from,previous_to:facts.previous_to,returning_customers:facts.returning_customers,
      groups:[...facts.groups,...inventory]},meta:{server_time:new Date(facts.server_time).toISOString(),graduation_demo_analytics:graduationDemoAnalytics === true}};
  },{isolationLevel:'RepeatableRead'});
}
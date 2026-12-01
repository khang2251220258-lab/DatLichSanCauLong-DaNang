import { digest } from './phase11b-restore-diagnostics.js';

export const CONSTRAINT_METADATA_PIN='5368fbca9c8b08de8b26036bd6ffee19014d61720554c89968e8e44a88b3987c';

const targets=[
  [278,'booking_series','booking_series_status_check',['status']],
  [335,'bookings','m02_bookings_cancelled_by_check',['cancelled_by']],
  [336,'bookings','m02_bookings_status_check',['status']],
  [337,'courts','m02_courts_status_check',['status']],
  [338,'facilities','m02_facilities_status_check',['status']],
  [339,'notifications','m02_notifications_event_type_check',['event_type']],
  [340,'owner_requests','m02_owner_requests_status_check',['status']],
  [341,'payment_proofs','m02_payment_proofs_status_check',['status']],
  [342,'refunds','m02_refunds_status_check',['status']],
  [343,'reviews','m02_reviews_status_check',['status']],
  [344,'users','m02_users_role_check',['role']],
  [345,'users','m02_users_status_check',['status']],
  [380,'owner_requests','m13_owner_requests_reviewed_metadata_check',['status','reviewed_by','reviewed_at']],
];

export function resolveConstraintTargets(metadata) {
  return targets.map(([position,table,name,columns])=>{
    const row=metadata.components?.catalog?.[position-1];
    if (row?.kind!=='constraint'||row.name!==name||typeof row.definition!=='string'
      || !row.definition.startsWith('c|CHECK ')) throw new Error('PHASE11B_CONSTRAINT_SOURCE_SCOPE_MISMATCH');
    return {position,table,name,columns,definition:row.definition};
  });
}

const query=`
  SELECT w.position, c.contype::text AS constraint_type,
    pg_catalog.pg_get_constraintdef(c.oid,true) AS definition_pretty,
    pg_catalog.pg_get_constraintdef(c.oid,false) AS definition_full,
    pg_catalog.pg_get_expr(c.conbin,c.conrelid,false) AS expression,
    c.conbin::text AS expression_node, c.convalidated AS validated,
    c.condeferrable AS deferrable, c.condeferred AS initially_deferred,
    c.connoinherit AS no_inherit, c.conislocal AS is_local, c.coninhcount AS inheritance_count,
    c.conparentid<>0 AS has_parent, c.confrelid<>0 AS has_referenced_table, c.conindid<>0 AS has_backing_index,
    ARRAY(SELECT a.attname::text
      FROM unnest(c.conkey) WITH ORDINALITY k(attnum,ord)
      JOIN pg_catalog.pg_attribute a ON a.attrelid=r.oid AND a.attnum=k.attnum ORDER BY k.ord) AS columns,
    ARRAY(SELECT pg_catalog.format_type(a.atttypid,a.atttypmod)
      FROM unnest(c.conkey) WITH ORDINALITY k(attnum,ord)
      JOIN pg_catalog.pg_attribute a ON a.attrelid=r.oid AND a.attnum=k.attnum ORDER BY k.ord) AS column_types,
    ARRAY(SELECT a.attcollation=0 OR a.attcollation='pg_catalog."default"'::pg_catalog.regcollation
      FROM unnest(c.conkey) WITH ORDINALITY k(attnum,ord)
      JOIN pg_catalog.pg_attribute a ON a.attrelid=r.oid AND a.attnum=k.attnum ORDER BY k.ord) AS default_or_no_collation
  FROM pg_catalog.jsonb_to_recordset($1::jsonb) AS w(position integer, "table" text, name text)
  JOIN pg_catalog.pg_namespace n ON n.nspname='public'
  JOIN pg_catalog.pg_class r ON r.relnamespace=n.oid AND r.relname=w."table"
  JOIN pg_catalog.pg_constraint c ON c.conrelid=r.oid AND c.connamespace=n.oid AND c.conname=w.name
  ORDER BY w.position, c.oid
`;

const syntaxWords=new Set(['CHECK','ANY','ALL','ARRAY','NULL','IS','NOT','NO','INHERIT','AND','OR','IN',
  'TEXT','VARCHAR','CHARACTER','VARYING','PG_CATALOG','CAST','AS','COLLATE','DEFAULT','VALID']);
export function safeCheckDefinition(text,target) {
  if(typeof text!=='string'||text.length>8192)return null;
  const allowedLiterals=new Set(target.definition.match(/'[A-Z_]+'/gu)??[]);
  const words=new Set([...syntaxWords,...target.columns.map(word=>word.toUpperCase())]);
  // Only structural tokens, known identifiers, and literals already present in this pinned CHECK may be shown.
  const tokens=text.match(/"[A-Za-z_][A-Za-z_0-9]*"|'[A-Z_]+'|[A-Za-z_][A-Za-z_0-9]*|::|<>|[=(),.\[\]]|\s+/gu)??[];
  if (tokens.join('')!==text || tokens.some(token=>{
    if (token.startsWith("'")) return !allowedLiterals.has(token);
    if (/^[A-Za-z_"]/u.test(token)) return !words.has(token.replaceAll('"','').toUpperCase());
    return false;
  })) return null;
  return text;
}

const nodes=['SCALARARRAYOPEXPR','ARRAYCOERCEEXPR','ARRAYEXPR','RELABELTYPE','COERCEVIAIO','COERCETODOMAIN',
  'COLLATEEXPR','BOOLEXPR','NULLTEST','CONST','VAR'];
const flags=['validated','deferrable','initially_deferred','no_inherit','is_local','has_parent','has_referenced_table','has_backing_index'];
function summarize(row,target) {
  if (!row) return null;
  if (!Array.isArray(row.columns)||!Array.isArray(row.column_types)||!Array.isArray(row.default_or_no_collation)
    || row.columns.length!==row.column_types.length || row.columns.length!==row.default_or_no_collation.length
    || flags.some(flag=>typeof row[flag]!=='boolean')||!Number.isInteger(row.inheritance_count)
    || typeof row.constraint_type!=='string' || typeof row.definition_pretty!=='string'
    || typeof row.definition_full!=='string') throw new Error('PHASE11B_CONSTRAINT_RESULT_INVALID');
  const expectedColumns=new Set(target.columns);
  return {
    constraint_type:/^[cfpuxnt]$/u.test(row.constraint_type)?row.constraint_type:null,
    pretty:safeCheckDefinition(row.definition_pretty,target),
    full:safeCheckDefinition(row.definition_full,target),
    expression:safeCheckDefinition(row.expression,target),
    catalog_fingerprint:digest({kind:'constraint',name:target.name,definition:row.constraint_type+'|'+row.definition_pretty}),
    definition_matches_pinned:row.constraint_type+'|'+row.definition_pretty===target.definition,
    expression_node_profile:Object.fromEntries(nodes.map(node=>[node,
      [...(row.expression_node??'').matchAll(new RegExp('\\{'+node+'(?= )','gu'))].length])),
    ...Object.fromEntries(flags.map(flag=>[flag,row[flag]])),
    inheritance_count:row.inheritance_count,
    columns:row.columns.map((name,index)=>({
      name:expectedColumns.has(name)?name:null,
      type:/^(?:character varying(?:\([0-9]{1,4}\))?|text|bigint|timestamp(?:\([0-9]\))? with time zone)$/u
        .test(row.column_types[index])?row.column_types[index]:null,
      default_or_no_collation:row.default_or_no_collation[index]===true,
    })),
  };
}

export async function readSelectedConstraintRows(client, selected) {
  const parameters=[JSON.stringify(selected.map(({position,table,name})=>({position,table,name})))];
  const {rows}=await client.query(query,parameters);
  if (!Array.isArray(rows)) throw new Error('PHASE11B_CONSTRAINT_RESULT_INVALID');
  return rows;
}

export async function readConstraintDiagnostics(client,selected,verifyIdentity) {
  await client.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  try {
    await verifyIdentity(client);
    async function inspect(){
      const context=(await client.query(`SELECT current_setting('search_path') AS path,
        'public'=ANY(current_schemas(true)) AS public_visible`)).rows[0];
      const rows=await readSelectedConstraintRows(client,selected);
      if (typeof context?.path!=='string'||typeof context.public_visible!=='boolean')
        throw new Error('PHASE11B_CONSTRAINT_RESULT_INVALID');
      return {rows,context:{search_path_fingerprint:digest(context.path),public_visible:context.public_visible}};
    }
    const initial=await inspect();
    await client.query('SET LOCAL search_path TO pg_catalog');
    const controlled=await inspect();
    const constraints=selected.map(target=>{
      const before=initial.rows.filter(row=>row.position===target.position);
      const after=controlled.rows.filter(row=>row.position===target.position);
      return {position:target.position,table:target.table,name:target.name,object_ref:digest(target.name),
        expected_definition:target.definition,
        expected_fingerprint:digest({kind:'constraint',name:target.name,definition:target.definition}),
        original_count:before.length,controlled_count:after.length,
        original:before.length===1?summarize(before[0],target):null,
        pg_catalog_path:after.length===1?summarize(after[0],target):null};
    });
    return {status:constraints.every(item=>item.original?.constraint_type==='c'&&item.pg_catalog_path?.constraint_type==='c')?'PASS':'MISMATCH',
      semantic_equivalence:'NOT_EVALUATED',search_path:{original:initial.context,pg_catalog:controlled.context},constraints};
  } finally { await client.query('ROLLBACK'); }
}

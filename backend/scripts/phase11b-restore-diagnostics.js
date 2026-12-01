import { sha256 } from './phase11b-local-safety.js';

const catalogKinds=['column','constraint','index','routine','trigger','sequence'];
const canonical = value => Array.isArray(value) ? value.map(canonical) : value && typeof value === 'object'
  ? (value instanceof Date ? value.toISOString() : Object.fromEntries(Object.keys(value).sort().map(key => [key,canonical(value[key])])))
  : value;
export const digest = value => sha256(JSON.stringify(canonical(value)));
const same = (left,right) => JSON.stringify(canonical(left))===JSON.stringify(canonical(right));

function occurrences(rows,key) {
  const groups=new Map();
  for (const {row,position} of rows) {
    const name=key(row);
    if (!groups.has(name)) groups.set(name,[]);
    groups.get(name).push({row,position});
  }
  return groups;
}

const positions = rows => rows.map(item=>item.position);
const indexed = rows => rows.map((row,index)=>({row,position:index+1}));
function compareRows(expected,actual,key,describeChange) {
  const result={expected_count:expected.length,actual_count:actual?.length??null,
    missing:[],unexpected:[],changed:[],order_only:false,moved_positions:[]};
  if (!actual) return {...result, comparable:false, order_only:null};
  const exp=occurrences(expected,key);
  const act=occurrences(actual,key);
  for (const name of new Set([...exp.keys(),...act.keys()])) {
    const unmatchedActual=[...(act.get(name)??[])];
    const unmatchedExpected=[];
    for (const entry of exp.get(name)??[]) {
      const match=unmatchedActual.findIndex(item=>same(item.row,entry.row));
      if (match<0) unmatchedExpected.push(entry);
      else unmatchedActual.splice(match,1);
    }
    const object_ref=digest(name);
    if (unmatchedExpected.length && unmatchedActual.length) {
      result.changed.push({object_ref,expected_positions:positions(unmatchedExpected),actual_positions:positions(unmatchedActual),
        expected_fingerprints:unmatchedExpected.map(item=>digest(item.row)),
        actual_fingerprints:unmatchedActual.map(item=>digest(item.row)),
        fields:unmatchedExpected.length===1 && unmatchedActual.length===1
          ? describeChange(unmatchedExpected[0].row,unmatchedActual[0].row) : null});
    } else if (unmatchedExpected.length) result.missing.push({object_ref,expected_positions:positions(unmatchedExpected)});
    else if (unmatchedActual.length) result.unexpected.push({object_ref,actual_positions:positions(unmatchedActual)});
  }
  if (!result.missing.length && !result.unexpected.length && !result.changed.length) {
    result.moved_positions=expected.flatMap((item,index)=>same(item.row,actual[index].row)?[]:[item.position]);
    result.order_only=result.moved_positions.length>0;
  }
  return {...result,comparable:true};
}

function fieldsChanged(expected,actual,fields) {
  return fields.filter(field=>!same(expected[field],actual[field]));
}

function definitionFields(expected,actual) {
  if (expected.kind!=='column') return ['definition'];
  const keys=['data_type','udt_name','is_nullable','character_maximum_length','numeric_precision',
    'numeric_scale','datetime_precision','column_default'];
  const split=definition=>{
    const parts=definition.split('|');
    return [...parts.slice(0,7),parts.slice(7).join('|')];
  };
  const left=split(expected.definition);
  const right=split(actual.definition);
  return keys.filter((_,index)=>!same(left[index],right[index]));
}

function catalogIsUtf8Ordered(rows) {
  if (!rows) return null;
  const cmp=(a,b)=>Buffer.compare(Buffer.from(a),Buffer.from(b));
  return rows.every((row,index)=>{
    if (index===0) return true;
    const previous=rows[index-1];
    return (cmp(previous.kind,row.kind)||cmp(previous.name,row.name))<=0;
  });
}

export function compareRestoreDiagnostics(source,current) {
  const ledger=compareRows(indexed(source.migrations),current.migrations&&indexed(current.migrations),
    row=>row.migration_name,(a,b)=>fieldsChanged(a,b,['checksum','finished_at','rolled_back_at']));
  const tables=compareRows(indexed(source.tables),current.tables&&indexed(current.tables),name=>name,()=>[]);
  const group=(rows,kind)=>indexed(rows).filter(item=>item.row.kind===kind);
  const catalog=Object.fromEntries(catalogKinds.map(kind=>[kind,compareRows(group(source.catalog,kind),
    current.catalog ? group(current.catalog,kind) : current.catalogByKind?.[kind] && indexed(current.catalogByKind[kind]),
    row=>row.name,definitionFields)]));
  const overallCatalog=compareRows(indexed(source.catalog),current.catalog&&indexed(current.catalog),
    row=>JSON.stringify([row.kind,row.name]),definitionFields);
  const counts=rows=>indexed(Object.entries(rows).map(([table,count])=>({table,count})));
  const rowCounts=compareRows(counts(source.row_counts),current.row_counts&&counts(current.row_counts),
    row=>row.table,()=>['count']);
  // JSON object key order is already immaterial in the strict comparator.
  rowCounts.order_only=false;
  rowCounts.moved_positions=[];
  const safeCount=count=>typeof count==='string' && /^\d+$/u.test(count)?count:null;
  const actualCounts=new Map(Object.entries(current.row_counts??{}).map(([table,count])=>[digest(table),safeCount(count)]));
  const expectedCounts=new Map(Object.entries(source.row_counts).map(([table,count])=>[digest(table),safeCount(count)]));
  rowCounts.values=[...rowCounts.missing,...rowCounts.unexpected,...rowCounts.changed].map(({object_ref})=>({
    object_ref,expected:expectedCounts.get(object_ref)??null,actual:actualCounts.get(object_ref)??null,
  }));
  return {ledger,tables,catalog,catalog_summary:{expected_count:overallCatalog.expected_count,
    actual_count:overallCatalog.actual_count??(catalogKinds.every(kind=>catalog[kind].comparable)
      ?catalogKinds.reduce((sum,kind)=>sum+catalog[kind].actual_count,0):null),
    order_only:overallCatalog.order_only,moved_positions:overallCatalog.moved_positions,
    expected_order_utf8:catalogIsUtf8Ordered(source.catalog),actual_order_utf8:catalogIsUtf8Ordered(current.catalog)},
    row_counts:rowCounts};
}

const safeSqlstate = new Set(['42501','42703','42809','42883','42P01','42P06','55P03','57014','XX000']);
const readOnlyStart='BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY';

export async function readRestoreDiagnostics(client, queries, verifyIdentity) {
  const issues=[];
  await client.query(readOnlyStart);
  try {
    await verifyIdentity(client);
    async function read(section,query,validRow=()=>true) {
      await client.query('SAVEPOINT restore_diagnostics');
      let rows;
      try {
        rows=(await query()).rows;
        if (!Array.isArray(rows)||!rows.every(validRow)) {rows=undefined;throw new Error();}
      } catch(error) {
        issues.push({section,sqlstate:safeSqlstate.has(error?.code)?error.code:null});
        await client.query('ROLLBACK TO SAVEPOINT restore_diagnostics');
      }
      await client.query('RELEASE SAVEPOINT restore_diagnostics');
      return rows;
    }
    const tableRows=await read('tables',()=>client.query(queries.tables),row=>typeof row?.table_name==='string');
    const tables=tableRows?.map(row=>row.table_name);
    const migrations=tables && !tables.includes('_prisma_migrations') ? [] :
      await read('ledger',()=>client.query(queries.ledger),row=>typeof row?.migration_name==='string');
    const validCatalogRow=row=>catalogKinds.includes(row?.kind)&&typeof row.name==='string'&&typeof row.definition==='string';
    const catalog=await read('catalog',()=>client.query(queries.catalog),validCatalogRow);
    const catalogByKind={};
    if (!catalog) {
      const branches=queries.catalog.trim()
        .match(/^SELECT kind,name,definition FROM \(\s*([\s\S]*?)\s*\) x ORDER BY kind,name$/u)?.[1]
        .split(/\s+UNION ALL\s+/u);
      if (branches?.length===catalogKinds.length) {
        for (const [index,kind] of catalogKinds.entries()) {
          const branch=branches[index];
          if (!branch.startsWith(`SELECT '${kind}'`)) continue;
          catalogByKind[kind]=await read(kind,()=>client.query(
            `SELECT kind,name,definition FROM (${branch}) x(kind,name,definition) ORDER BY kind,name`),validCatalogRow);
        }
      }
    }
    const row_counts=tables?Object.create(null):undefined;
    for (const table of tables??[]) {
      if (table==='_prisma_migrations') continue;
      const name='"'+table.replaceAll('"','""')+'"';
      const countRows=await read('row_count:'+digest(table),async()=>{
        const result=await client.query('SELECT count(*)::text AS count FROM public.'+name);
        if (result.rows?.length!==1 || !/^\d+$/u.test(result.rows[0]?.count??'')) throw new Error();
        return result;
      });
      if (countRows) row_counts[table]=String(countRows[0].count);
    }
    const context=(await read('context',()=>client.query(`
      SELECT current_setting('server_version_num') version_num, d.datlocprovider::text provider,
             d.datcollate collation,d.datctype ctype,d.datcollversion collation_version,
             to_jsonb(d)->>'datlocale' locale,current_setting('search_path') search_path
      FROM pg_catalog.pg_database d WHERE d.datname=current_database()
    `)))?.[0];
    const setting=value=>typeof value==='string' && /^[a-zA-Z0-9_. @()-]{1,100}$/u.test(value)?value:null;
    return {tables,migrations,catalog,catalogByKind,row_counts,issues,context:context?{
      version_num:setting(context.version_num),provider:setting(context.provider),
      collation:setting(context.collation),ctype:setting(context.ctype),locale:setting(context.locale),
      collation_version:setting(context.collation_version),
      search_path_fingerprint:typeof context.search_path==='string'?digest(context.search_path):null,
    }:null};
  } finally {
    await client.query('ROLLBACK');
  }
}

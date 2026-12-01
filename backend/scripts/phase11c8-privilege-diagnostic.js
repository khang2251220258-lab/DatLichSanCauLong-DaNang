import { createHash } from 'node:crypto';

const pinnedHash='af2ad149a56364da32bcbf2dfd403ff532eeab15e97350188c2527d0e228428c';
const queries=['ownership','grants','memberships','effectivePrivileges','tablePrivileges','sequencePrivileges',
  'rowSecurity','routinePrivileges','unexpectedRelations','unauthorizedSchemas','defaultAclViolations'];

export function pinnedPrivilegeQueries(source) {
  if (createHash('sha256').update(source).digest('hex')!==pinnedHash)
    throw Object.assign(new Error(),{code:'DIAGNOSTIC_PRIVILEGE_SOURCE_MISMATCH'});
  const text=source.toString('utf8');
  const pinned=new Map(queries.map(key=>{
    const marker='const '+key+' = (await client.query(`';
    const sql=text.split(marker)[1].split('`')[0];
    return [sql,key];
  }));
  const grants=[...pinned].find(([,key])=>key==='grants')[0];
  const original="d.defaclrole::regrole::text||':'||d.defaclobjtype";
  pinned.set(grants.replace(original,original+'::text'),'grantsExplicitCast');
  pinned.set(`SELECT m.admin_option,m.inherit_option,m.set_option,
      member.rolname='postgres' AND grantor.rolname='supabase_admin' matches_observed_pair
    FROM pg_catalog.pg_auth_members m
    JOIN pg_catalog.pg_roles member ON member.oid=m.member
    JOIN pg_catalog.pg_roles granted ON granted.oid=m.roleid
    JOIN pg_catalog.pg_roles grantor ON grantor.oid=m.grantor
    WHERE granted.rolname=current_user`,'incomingRoleOptions');
  pinned.set(`SELECT
      pg_has_role(current_user,oid,'MEMBER') is_member,
      pg_has_role(current_user,oid,'USAGE') can_inherit,
      pg_has_role(current_user,oid,'SET') can_set
    FROM pg_catalog.pg_roles WHERE rolname<>current_user`,'effectiveRolePaths');
  pinned.set(`SELECT
      has_any_column_privilege(current_user,c.oid,'INSERT, UPDATE, REFERENCES') can_write_or_reference,
      has_any_column_privilege(current_user,c.oid,'SELECT WITH GRANT OPTION') can_delegate_select,
      has_table_privilege(current_user,c.oid,'MAINTAIN') can_maintain
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind IN ('r','p')`,'effectiveColumnRights');
  pinned.set(`SELECT
      has_sequence_privilege(current_user,c.oid,'SELECT WITH GRANT OPTION') can_delegate_select
    FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
    WHERE n.nspname='public' AND c.relkind='S'`,'sequenceGrantOptions');
  pinned.set(`SELECT
      has_database_privilege(current_user,current_database(),'CONNECT WITH GRANT OPTION, TEMP WITH GRANT OPTION') can_delegate_database,
      has_schema_privilege(current_user,'public','USAGE WITH GRANT OPTION') can_delegate_schema`,'scopeGrantOptions');
  return pinned;
}

export function privilegeAssertions({roles,...data}, config, baselineTables) {
  const findings=[];
  const actorName=config.identity.user;
  const expectedTables=new Set(['_prisma_migrations',...baselineTables]);
  const count=(assertion,expected,actual)=>findings.push({assertion,expected,actual,pass:expected===actual});
  const bool=(assertion,expected,actual)=>count(assertion,expected,typeof actual==='boolean'?actual:null);
  const actor=roles?.filter(row=>row.rolname===actorName);
  config.requiredRoles.forEach((role,index)=>bool(`REQUIRED_ROLE_${index+1}`,true,roles?.some(row=>row.rolname===role)));
  count('ACTOR_ROW_COUNT',1,actor?.length??null);
  for (const [key,expected] of Object.entries({
    rolcanlogin:true,rolinherit:false,rolsuper:false,rolcreaterole:false,rolcreatedb:false,rolreplication:false,rolbypassrls:false,
  })) bool(key,expected,actor?.[0]?.[key]);
  count('ACTOR_MEMBERSHIPS',0,data.memberships?.filter(row=>row.member===actorName||row.granted_role===actorName).length??null);
  count('ACTOR_OUTBOUND_MEMBERSHIPS',0,data.memberships?.filter(row=>row.member===actorName).length??null);
  count('ACTOR_INCOMING_MEMBERSHIPS',0,data.memberships?.filter(row=>row.granted_role===actorName).length??null);
  count('ACTOR_OWNERSHIP',0,data.ownership?.filter(row=>row.owner===actorName).length??null);
  const effective=data.effectivePrivileges?.[0];
  count('EFFECTIVE_ROW_COUNT',1,data.effectivePrivileges?.length??null);
  count('EFFECTIVE_KEY_COUNT',5,effective?Object.keys(effective).length:null);
  for (const [key,expected] of Object.entries({database_connect:true,database_create:false,schema_usage:true,schema_create:false}))
    bool(key,expected,effective?.[key]);
  bool('DATABASE_TEMP_IS_BOOLEAN',true,effective&&typeof effective.database_temp==='boolean');

  function relations(prefix,rows,key,expectedCount,expectedNames,fields) {
    count(`${prefix}_ROW_COUNT`,expectedCount,rows?.length??null);
    count(`${prefix}_UNIQUE_NAMES`,expectedCount,rows?new Set(rows.map(row=>row[key])).size:null);
    count(`${prefix}_INVALID_NAMES`,0,rows?.filter(row=>expectedNames?!expectedNames.has(row[key]):!row[key]).length??null);
    for (const [field,expected] of Object.entries(fields)){
      count(`${prefix}_${field}_NON_BOOLEAN`,0,rows?.filter(row=>typeof row[field]!=='boolean').length??null);
      count(`${prefix}_${field}_MISMATCH`,0,rows?.filter(row=>typeof row[field]==='boolean'&&row[field]!==expected).length??null);
    }
  }
  relations('TABLE',data.tablePrivileges,'table_name',expectedTables.size,expectedTables,{
    can_select:true,can_insert:false,can_update:false,can_delete:false,can_truncate:false,can_references:false,can_trigger:false,
  });
  relations('SEQUENCE',data.sequencePrivileges,'sequence_name',21,null,{can_select:true,can_usage:false,can_update:false});
  relations('RLS',data.rowSecurity,'table_name',expectedTables.size,expectedTables,{row_security:false,force_row_security:false});
  for (const key of ['routinePrivileges','unexpectedRelations','unauthorizedSchemas','defaultAclViolations'])
    count(key,0,data[key]?.length??null);
  const incoming=data.incomingRoleOptions;
  if (incoming) {
    count('INCOMING_OTHER_MEMBER_OR_GRANTOR',0,incoming.filter(row=>row.matches_observed_pair!==true).length);
    for (const key of ['admin_option','inherit_option','set_option']) {
      count(`INCOMING_${key}_TRUE`,0,incoming.filter(row=>row[key]===true).length);
      count(`INCOMING_${key}_NON_BOOLEAN`,0,incoming.filter(row=>typeof row[key]!=='boolean').length);
    }
  }
  for (const [key,expectedCount,fields] of [
    ['effectiveRolePaths',null,['is_member','can_inherit','can_set']],
    ['effectiveColumnRights',expectedTables.size,['can_write_or_reference','can_delegate_select','can_maintain']],
    ['sequenceGrantOptions',21,['can_delegate_select']],
    ['scopeGrantOptions',1,['can_delegate_database','can_delegate_schema']],
  ]) {
    const rows=data[key];
    if (!rows) continue;
    if(expectedCount!==null) count(`${key}_ROW_COUNT`,expectedCount,rows.length);
    for(const field of fields) count(`${key}_${field}_NOT_FALSE`,0,rows.filter(row=>row[field]!==false).length);
  }
  return findings;
}

import { CONSTRAINT_METADATA_PIN, resolveConstraintTargets } from './phase11b-constraint-diagnostics.js';

const varcharArray=/ARRAY\[('[A-Z_]+'::character varying(?:, '[A-Z_]+'::character varying)*)\]::text\[\]/gu;

function expectedElementCast(definition) {
  const matches=[...definition.matchAll(varcharArray)];
  if (matches.length!==1) throw new Error('PHASE11B_CONSTRAINT_SOURCE_SCOPE_MISMATCH');
  const [array,elements]=matches[0];
  return definition.replace(array,'ARRAY['+elements.split(', ').map(element=>element+'::text').join(', ')+']');
}

const expectedFlags={
  validated:true,deferrable:false,initially_deferred:false,no_inherit:false,is_local:true,
  inheritance_count:0,has_parent:false,has_referenced_table:false,has_backing_index:false,
};

// Compare a pinned M3 restore with its source. Keep the live snapshot and its checkpoint hash unchanged.
export function projectVerifiedM3Catalog(payload, catalog, constraintRows) {
  if (payload.metadataSha256!==CONSTRAINT_METADATA_PIN)
    throw new Error('PHASE11B_CONSTRAINT_SOURCE_SCOPE_MISMATCH');
  const targets=resolveConstraintTargets(payload.metadata);
  if (!Array.isArray(catalog)||!Array.isArray(constraintRows)||constraintRows.length!==targets.length)
    throw new Error('PHASE11B_RESTORE_MISMATCH: catalog');
  const projected=[...catalog];
  for (const {position,name,columns,definition} of targets) {
    const matches=constraintRows.filter(row=>row?.position===position);
    const row=matches[0];
    const current=catalog[position-1];
    if (matches.length!==1 || current?.kind!=='constraint'||current.name!==name
      || row.constraint_type!=='c' || 'c|'+row.definition_pretty!==current.definition
      || Object.entries(expectedFlags).some(([field,value])=>row[field]!==value)
      || !Array.isArray(row.columns)||row.columns.length!==columns.length||new Set(row.columns).size!==columns.length
      || columns.some(column=>!row.columns.includes(column))
      || !Array.isArray(row.default_or_no_collation)||row.default_or_no_collation.length!==columns.length
      || row.default_or_no_collation.some(value=>value!==true)
      || (current.definition!==definition && current.definition!==expectedElementCast(definition)))
      throw new Error('PHASE11B_RESTORE_MISMATCH: catalog');
    projected[position-1]={...current,definition};
  }
  return projected;
}

import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PINNED_MIGRATION_INVENTORY } from './audit-production-database.js';
import { sha256 } from './prepare-facility-integration.js';

export function classifyDevelopmentMigrations(inventory, pinned = PINNED_MIGRATION_INVENTORY) {
  const planned = new Map(pinned.map(item=>[item.name,item.checksum]));
  const actual = new Map(inventory.map(item=>[item.name,item.checksum]));
  if (actual.size !== inventory.length) throw new Error('DUPLICATE_MIGRATION_NAME');
  const missing = pinned.filter(item=>!actual.has(item.name)).map(item=>item.name);
  const changed = pinned.filter(item=>actual.has(item.name) && actual.get(item.name)!==item.checksum).map(item=>item.name);
  const candidates = inventory.filter(item=>!planned.has(item.name)).map(item=>({...item,applicationState:'UNKNOWN'}));
  return {mode:'OFFLINE_DEVELOPMENT_INVENTORY',missing,changed,candidates,
    pinnedBaselineMatches:!missing.length && !changed.length,
    exactProductionInventory:!missing.length && !changed.length && !candidates.length};
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  if (process.argv.length !== 2) throw new Error('OFFLINE_INVENTORY_ONLY');
  const root=fileURLToPath(new URL('../prisma/migrations/',import.meta.url));
  const inventory=readdirSync(root,{withFileTypes:true}).filter(entry=>entry.isDirectory() && /^\d{14}_[a-z0-9_]+$/.test(entry.name))
    .map(entry=>entry.name).sort().map(name=>({name,checksum:sha256(readFileSync(resolve(root,name,'migration.sql')))}));
  process.stdout.write(JSON.stringify(classifyDevelopmentMigrations(inventory),null,2)+'\n');
}

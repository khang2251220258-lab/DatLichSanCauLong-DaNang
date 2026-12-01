import { assertBackupConfig } from './production-backup-safety.js';

try {
  assertBackupConfig(process.env);
  console.log('PRODUCTION NATIVE BACKUP CONFIG: PASS');
} catch (error) {
  console.error('PRODUCTION NATIVE BACKUP CONFIG: BLOCKED');
  console.error(`SAFE ERROR: ${error?.code || 'PRODUCTION_BACKUP_CONFIG_FAILED'}`);
  process.exitCode=1;
}

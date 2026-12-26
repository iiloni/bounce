import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { backUpBeforeUpdate, finishUpdate } from '../backups/beforeUpdate';
import { backupConfig } from '../backups/config';
import { env } from '../env';
import { db, sql } from './client';
import { migrationsFolder } from './migrations';
import { setReplicaIdentities } from './replicaIdentity';

if (env.BOUNCE_UPDATE_BACKUPS) {
  await backUpBeforeUpdate(backupConfig, env.BOUNCE_UPDATE_BACKUPS_KEPT);
}
await migrate(db, { migrationsFolder });
// Also when these backups are off for now: the data changes from here on, and one made before that
// must not count for a later update.
await finishUpdate(backupConfig);
await setReplicaIdentities(sql);
await sql.end();
console.log('Migrations applied');

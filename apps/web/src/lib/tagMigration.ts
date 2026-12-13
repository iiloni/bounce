import { idSchema, TAG_ICONS } from '@bounce/shared';
import { z } from 'zod';

const record = z.record(z.string(), z.unknown());
const icon = z.enum(TAG_ICONS);
const queued = z.looseObject({
  mutations: z.array(z.looseObject({ collectionId: z.string(), globalKey: z.string() })),
});

// Match migration 0006. A category and a flat tag could have the same device UUID.
function rootId(value: unknown) {
  const id = idSchema.parse(value);
  return (15 - Number.parseInt(id[0]!, 16)).toString(16) + id.slice(1);
}

/** Upgrade persisted mutations before the offline executor looks up the collection by name. */
export function migrateTagWrites(serialized: string): string {
  if (
    !serialized.includes('"categories"') &&
    !serialized.includes('"categoryId"') &&
    !serialized.includes('"tags"')
  )
    return serialized;
  const tx = queued.parse(JSON.parse(serialized));
  let changed = false;
  const legacyColorKeys: string[] = [];
  for (const mutation of tx.mutations) {
    const legacy = mutation.collectionId === 'categories';
    if (legacy) {
      mutation.collectionId = 'tags';
      mutation.globalKey =
        'KEY::tags/' + rootId(mutation.globalKey.slice('KEY::categories/'.length));
      const writing = mutation.type === 'insert' ? mutation.modified : mutation.changes;
      if (typeof record.safeParse(writing).data?.color === 'string')
        legacyColorKeys.push(mutation.globalKey);
      changed = true;
    }
    for (const field of ['original', 'modified', 'changes'] as const) {
      const row = record.safeParse(mutation[field]).data;
      if (!row) continue;
      if (mutation.collectionId === 'trackers' && 'categoryId' in row) {
        row.primaryTagId = row.categoryId === null ? null : rootId(row.categoryId);
        delete row.categoryId;
      } else if (mutation.collectionId === 'tags') {
        if (legacy && 'id' in row) row.id = rootId(row.id);
        if (legacy && 'icon' in row && !icon.safeParse(row.icon).success) row.icon = null;
        if ('id' in row && !('parentId' in row)) {
          Object.assign(row, { parentId: null, icon: null, color: null, position: null, ...row });
        } else if (!legacy) continue;
      } else continue;
      mutation[field] = row;
      changed = true;
    }
  }
  if (!changed) return serialized;
  if (legacyColorKeys.length)
    tx.metadata = { ...record.safeParse(tx.metadata).data, legacyColorKeys };
  tx.keys = tx.mutations.map((mutation) => mutation.globalKey);
  return JSON.stringify(tx);
}

/** Persistence stores JSON rows in generated tables; only the retired collection is removed. */
export async function dropCategoryCache(
  query: (statement: string) => Promise<readonly unknown[]>,
  execute: (statement: string) => Promise<unknown>,
) {
  if (
    !(await query("SELECT 1 FROM sqlite_master WHERE type='table' AND name='collection_registry'"))
      .length
  )
    return;
  const mapping = z
    .object({ table_name: z.string(), tombstone_table_name: z.string() })
    .optional()
    .parse(
      (
        await query(
          "SELECT table_name, tombstone_table_name FROM collection_registry WHERE collection_id='categories'",
        )
      )[0],
    );
  if (!mapping) return;
  await execute('BEGIN IMMEDIATE');
  try {
    for (const name of [mapping.table_name, mapping.tombstone_table_name])
      await execute('DROP TABLE IF EXISTS "' + name.replaceAll('"', '""') + '"');
    for (const table of [
      'applied_tx',
      'collection_metadata',
      'persisted_index_registry',
      'collection_version',
      'leader_term',
      'collection_reset_epoch',
      'collection_registry',
    ])
      await execute(`DELETE FROM ${table} WHERE collection_id='categories'`);
    await execute('COMMIT');
  } catch (error) {
    await execute('ROLLBACK');
    throw error;
  }
}

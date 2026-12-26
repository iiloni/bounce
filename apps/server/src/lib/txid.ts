import { type SQL, sql } from 'drizzle-orm';
import type { PgTable } from 'drizzle-orm/pg-core';
import type { Transaction } from '../db/client';

/**
 * The id of the transaction a write is in. A client waits for Electric to stream that
 * transaction back before it drops its optimistic copy of the change.
 */
export async function currentTxid(tx: Transaction) {
  const [row] = await tx.execute<{ txid: string }>(
    sql`SELECT pg_current_xact_id()::xid::text AS txid`,
  );
  return Number(row?.txid);
}

/**
 * The answer to a write that finds its change made already: the transaction that last wrote the row
 * it finds, for a device that lost the answer of its first try (`docs/sync.md`, "Taken"). It names
 * none when there is no such row.
 *
 * That is Postgres's own `xmin`. A row written in a savepoint would have the savepoint's, which never
 * streams, so never nest `tx.transaction` around a write to a synced row.
 */
export async function alreadyApplied(tx: Transaction, table: PgTable, where: SQL | undefined) {
  const [row] = await tx
    .select({ appliedTxid: sql`${table}.xmin::text`.mapWith(Number) })
    .from(table)
    .where(where);
  return { txid: null, ...row };
}

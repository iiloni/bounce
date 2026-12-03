import { getTableName } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { invites, pushKeys, pushSubscriptions, reminders, session } from '../db/schema';
import { SHAPES } from '../routes/shapes';
import { CREDENTIAL_TABLES } from './postgres';

const synced = () => Object.values(SHAPES).map(({ table }) => table);

describe('what backups leave out (ADR 0009)', () => {
  it('is the sessions alone, which are never synced', () => {
    expect([...CREDENTIAL_TABLES]).toEqual([getTableName(session)]);
    expect(synced()).not.toContain(getTableName(session));
  });

  it('keeps the push identity and subscriptions, as Catch does, without syncing them', () => {
    for (const table of [pushKeys, pushSubscriptions]) {
      expect(CREDENTIAL_TABLES).not.toContain(getTableName(table));
      expect(synced()).not.toContain(getTableName(table));
    }
  });

  it('keeps invites and reminders', () => {
    for (const table of [invites, reminders]) {
      expect(CREDENTIAL_TABLES).not.toContain(getTableName(table));
    }
  });
});

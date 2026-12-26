import { once } from 'node:events';
import { type AddressInfo, createServer } from 'node:net';
import { getTableName } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { invites, pushKeys, pushSubscriptions, reminders, session } from '../db/schema';
import { SHAPES } from '../routes/shapes';
import { CREDENTIAL_TABLES, hasBounceData } from './postgres';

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

it('asks nothing of a connection that a pooler in front of Postgres refuses', async () => {
  // PgBouncer turns away a connection that starts with any setting but a few.
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const started = new Promise<string[]>((resolve) => {
    server.on('connection', (socket) => {
      socket.on('error', () => {});
      socket.once('data', (data) => {
        // The message's length and the protocol's version, then names and values in turn.
        const settings = data.subarray(8).toString().split('\0');
        resolve(settings.filter((name, index) => name && index % 2 === 0));
        const refusal = 'SFATAL\0C08P01\0Munsupported startup parameter\0\0';
        const header = Buffer.from('E....');
        header.writeInt32BE(refusal.length + 4, 1);
        socket.end(Buffer.concat([header, Buffer.from(refusal)]));
      });
    });
  });
  const { port } = server.address() as AddressInfo;
  await expect(hasBounceData(`postgres://bounce:bounce@127.0.0.1:${port}/bounce`)).rejects.toThrow(
    /unsupported/,
  );
  const allowed = ['user', 'database', 'client_encoding', 'application_name'];
  expect((await started).filter((name) => !allowed.includes(name))).toEqual([]);
  server.close();
});

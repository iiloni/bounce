import {
  API_PROTOCOL_HEADER,
  API_PROTOCOL_VERSION,
  healthSchema,
  INVITE_HEADER,
  SUPPORTED_API_PROTOCOLS,
  TIME_ZONE_HEADER,
} from '@bounce/shared';
import { describe, expect, it } from 'vitest';
import { createApp, MAX_JSON_BODY_BYTES } from './app';

const app = createApp();
const request = (path: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  headers.set(API_PROTOCOL_HEADER, String(API_PROTOCOL_VERSION));
  return app.request(path, { ...init, headers });
};

describe('api', () => {
  it('reports health', async () => {
    const res = await app.request('/api/health');
    expect(res.status).toBe(200);
    expect(healthSchema.parse(await res.json())).toEqual({ ok: true });
  });

  it('answers 404 for a route it does not have', async () => {
    expect((await request('/api/nothing')).status).toBe(404);
  });

  it('rejects requests without a session', async () => {
    for (const path of [
      'admin/users',
      'admin/invites',
      'shapes/homes',
      'shapes/nothing',
      'updates',
      'updates/releases',
    ]) {
      expect((await request(`/api/${path}`)).status, path).toBe(401);
    }
    for (const [method, path] of [
      ['PATCH', 'home'],
      ['POST', 'tags'],
      ['PATCH', 'tags/1'],
      ['DELETE', 'tags/1'],
    ]) {
      expect((await request(`/api/${path}`, { method })).status, path).toBe(401);
    }
  });

  it('refuses a body over the limit', async () => {
    const res = await request('/api/auth/sign-in/email', {
      method: 'POST',
      body: 'x'.repeat(MAX_JSON_BODY_BYTES + 1),
    });
    expect(res.status).toBe(413);
  });

  it('lets the native app call it from its own origin, and no other origin', async () => {
    const preflight = (origin: string) =>
      app.request('/api/auth/sign-up/email', {
        method: 'OPTIONS',
        headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
      });
    const allowed = await preflight('https://localhost');
    expect(allowed.headers.get('access-control-allow-origin')).toBe('https://localhost');
    const headers = allowed.headers.get('access-control-allow-headers');
    for (const name of [API_PROTOCOL_HEADER, INVITE_HEADER, TIME_ZONE_HEADER, 'Authorization']) {
      expect(headers).toContain(name);
    }
    const refused = await preflight('https://elsewhere.example');
    expect(refused.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('protocol gate', () => {
  it('advertises the supported range without a protocol header', async () => {
    const res = await app.request('/api/compatibility');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual(SUPPORTED_API_PROTOCOLS);
  });

  it.each([
    ['a missing header', undefined],
    ['a newer client', String(SUPPORTED_API_PROTOCOLS.max + 1)],
    ['an older client', String(SUPPORTED_API_PROTOCOLS.min - 1)],
    ['a malformed header', '1.5'],
  ])('refuses data requests from %s', async (_name, header) => {
    for (const path of ['/api/shapes/homes', '/api/admin/users', '/api/push/key', '/api/nothing']) {
      const res = await app.request(path, {
        headers: header === undefined ? {} : { [API_PROTOCOL_HEADER]: header },
      });
      expect(res.status).toBe(426);
      expect(await res.json()).toMatchObject({
        code: 'INCOMPATIBLE_PROTOCOL',
        protocol: SUPPORTED_API_PROTOCOLS,
      });
    }
  });

  it.each([
    ['the check a device learns it from', '/api/compatibility', 200],
    ['a refused protocol', '/api/shapes/homes', 426],
    ['a route it does not have', '/api/nothing', 426],
    ['a backup link without a ticket', '/api/admin/backups/backup.tar/download', 401],
  ])('marks %s as its own answer, readable from another origin', async (_name, path, status) => {
    const res = await app.request(path, { headers: { Origin: 'https://localhost' } });
    expect(res.status).toBe(status);
    expect(res.headers.get(API_PROTOCOL_HEADER)).toBe(String(SUPPORTED_API_PROTOCOLS.max));
    expect(res.headers.get('Access-Control-Expose-Headers')).toContain(API_PROTOCOL_HEADER);
  });

  // Only by the mark does a device tell an ended session from a 401 of a proxy's.
  it.each([
    ['GET', '/api/shapes/homes'],
    ['PATCH', '/api/home'],
    ['PATCH', '/api/user-settings'],
    ['PATCH', '/api/trackers/1'],
    ['POST', '/api/trackers/1/completions'],
    ['POST', '/api/reminders/1/snooze'],
    ['GET', '/api/reminders/alarms'],
    ['GET', '/api/reminders/1/ring?at=1'],
    ['GET', '/api/push/key'],
    ['GET', '/api/admin/users'],
    ['GET', '/api/admin/backups'],
    ['POST', '/api/admin/backups/upload'],
    ['GET', '/api/updates'],
  ])('marks its 401 to %s %s, readable from another origin', async (method, path) => {
    const res = await request(path, { method, headers: { Origin: 'https://localhost' } });
    expect(res.status).toBe(401);
    expect(res.headers.get(API_PROTOCOL_HEADER)).toBe(String(SUPPORTED_API_PROTOCOLS.max));
    expect(res.headers.get('Access-Control-Expose-Headers')).toContain(API_PROTOCOL_HEADER);
  });

  it('lets an app of any protocol find the version to update to', async () => {
    for (const path of ['/api/updates', '/api/updates/releases']) {
      // Past the gate, the routes still want a session.
      expect((await app.request(path)).status, path).toBe(401);
      const header = { [API_PROTOCOL_HEADER]: String(SUPPORTED_API_PROTOCOLS.max + 1) };
      expect((await app.request(path, { headers: header })).status, path).toBe(401);
    }
    expect((await app.request('/api/updates', { method: 'POST' })).status).toBe(426);
  });
});

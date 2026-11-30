import { API_PROTOCOL_HEADER, API_PROTOCOL_VERSION } from '@bounce/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./serverUrl', () => ({ getServerUrl: () => 'https://bounce.example' }));
const auth = vi.hoisted(() => ({ token: null as string | null }));
vi.mock('./auth', () => ({ getAuthToken: () => auth.token }));
const fetcher = vi.fn();
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const compatible = { min: API_PROTOCOL_VERSION, max: API_PROTOCOL_VERSION };
const newer = { min: API_PROTOCOL_VERSION + 1, max: API_PROTOCOL_VERSION + 1 };
const home = 'https://bounce.example/api/home';
beforeEach(() => {
  vi.resetModules();
  fetcher.mockReset();
  auth.token = null;
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => vi.unstubAllGlobals());

describe('client compatibility transport', () => {
  it('coalesces bootstrap checks and declares its protocol without losing auth headers', async () => {
    fetcher.mockImplementation(async (url: string) =>
      json(url.endsWith('/compatibility') ? compatible : {}),
    );
    const { compatibleFetch } = await import('./compatibility');
    await Promise.all([
      compatibleFetch(home, { headers: { Authorization: 'Bearer token' } }),
      compatibleFetch('https://bounce.example/api/admin/users'),
    ]);
    expect(
      fetcher.mock.calls.filter(([url]) => String(url).endsWith('/compatibility')),
    ).toHaveLength(1);
    const headers = fetcher.mock.calls.find(([url]) => url === home)?.[1].headers as Headers;
    expect(headers.get(API_PROTOCOL_HEADER)).toBe(String(API_PROTOCOL_VERSION));
    expect(headers.get('Authorization')).toBe('Bearer token');
  });

  it.each([
    ['client-too-old', newer, 200],
    ['server-too-old', null, 404],
  ] as const)('blocks %s before sending data', async (issue, range, status) => {
    fetcher.mockResolvedValueOnce(json(range, status));
    const { compatibleFetch, CompatibilityError } = await import('./compatibility');
    await expect(compatibleFetch(home, { method: 'POST' })).rejects.toBeInstanceOf(
      CompatibilityError,
    );
    expect(fetcher).toHaveBeenCalledTimes(1);
    const { getSyncStatus } = await import('./syncStatus');
    expect(getSyncStatus().incompatibility).toBe(issue);
  });

  it('detects an upgrade that races a successful bootstrap check', async () => {
    fetcher
      .mockResolvedValueOnce(json(compatible))
      .mockResolvedValueOnce(
        json({ code: 'INCOMPATIBLE_PROTOCOL', error: 'Update', protocol: newer }, 426),
      );
    const { compatibleFetch, CompatibilityError } = await import('./compatibility');
    await expect(compatibleFetch(home)).rejects.toBeInstanceOf(CompatibilityError);
    const { getSyncStatus } = await import('./syncStatus');
    expect(getSyncStatus().incompatibility).toBe('client-too-old');
  });

  it('resumes once the server supports this client again', async () => {
    fetcher.mockResolvedValueOnce(json(newer));
    const { checkCompatibility, compatibleFetch } = await import('./compatibility');
    const { getSyncStatus } = await import('./syncStatus');
    await expect(compatibleFetch(home)).rejects.toThrow('Waiting for an app update');
    fetcher.mockResolvedValueOnce(json(compatible)).mockResolvedValueOnce(json({}));
    await checkCompatibility(true);
    expect(getSyncStatus().incompatibility).toBeNull();
    expect((await compatibleFetch(home)).status).toBe(200);
  });

  it('reports a refused session, but not one this device has since replaced', async () => {
    const { compatibleFetch } = await import('./compatibility');
    const { getSyncStatus } = await import('./syncStatus');
    auth.token = 'new';
    fetcher.mockResolvedValueOnce(json(compatible)).mockImplementation(async () => json({}, 401));
    await compatibleFetch(home, { headers: { Authorization: 'Bearer old' } });
    expect(getSyncStatus().signedOut).toBe(false);
    await compatibleFetch(home, { headers: { Authorization: 'Bearer new' } });
    expect(getSyncStatus().signedOut).toBe(true);
  });

  it.each([new Error('Offline'), json({ min: 2, max: 1 }), json({}, 503)])(
    'keeps unavailable or malformed bootstrap responses retryable',
    async (response) => {
      if (response instanceof Error) fetcher.mockRejectedValueOnce(response);
      else fetcher.mockResolvedValueOnce(response);
      const { ensureCompatible } = await import('./compatibility');
      await expect(ensureCompatible()).rejects.not.toHaveProperty('name', 'ZodError');
      fetcher.mockResolvedValueOnce(json(compatible));
      await expect(ensureCompatible()).resolves.toBeUndefined();
    },
  );
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => vi.fn(() => true));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: native } }));

import { choosesServer, getServerUrl, needsServerUrl, setServerUrl } from './serverUrl';

beforeEach(() => {
  localStorage.clear();
  native.mockReturnValue(true);
  vi.stubEnv('DEV', false);
  vi.stubEnv('BOUNCE_DEV_SERVER_URL', '');
});
afterEach(() => vi.unstubAllEnvs());

describe('server selection', () => {
  it('pins a bundled native dev app to its worktree instead of a previously configured server', () => {
    setServerUrl('https://bounce.example');
    vi.stubEnv('BOUNCE_DEV_SERVER_URL', 'http://devbox:17080');
    expect(getServerUrl()).toBe('http://devbox:17080');
    expect(needsServerUrl()).toBe(false);
    expect(choosesServer()).toBe(false);
  });

  it('keeps ordinary native builds on the server setup path', () => {
    expect(needsServerUrl()).toBe(true);
    setServerUrl('https://bounce.example/path');
    expect(getServerUrl()).toBe('https://bounce.example');
    expect(needsServerUrl()).toBe(false);
    expect(choosesServer()).toBe(true);
  });

  it('uses the page origin for the web even when a dev API URL is supplied', () => {
    native.mockReturnValue(false);
    vi.stubEnv('BOUNCE_DEV_SERVER_URL', 'http://devbox:17080');
    expect(getServerUrl()).toBe(window.location.origin);
    expect(needsServerUrl()).toBe(false);
    expect(choosesServer()).toBe(false);
  });

  it('uses the Vite origin for native live reload', () => {
    vi.stubEnv('DEV', true);
    expect(getServerUrl()).toBe(window.location.origin);
    expect(needsServerUrl()).toBe(false);
    expect(choosesServer()).toBe(false);
  });
});

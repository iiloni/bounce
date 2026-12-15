import { afterEach, describe, expect, it, vi } from 'vitest';
import { memoryCaches } from '@/test/cacheStorage';
import {
  notificationIconUrl,
  rememberedNotificationIcon,
  rememberNotificationIcon,
} from './notifications';

afterEach(() => vi.unstubAllGlobals());

describe('reminder notification icons', () => {
  // As vite-plugin-pwa lists them: relative to the worker, every channel's artwork in one build.
  const precached = [
    'apple-touch-icon.png',
    'dev/pwa-192x192.png',
    'dev/pwa-512x512.png',
    'preview/pwa-192x192.png',
    'pwa-192x192.png',
    'pwa-512x512.png',
  ];

  it("show the chosen icon's artwork, so a preview build can wear Stable's", () => {
    expect(notificationIconUrl(precached, 'stable', 'preview')).toBe('pwa-192x192.png');
    expect(notificationIconUrl(precached, 'preview', 'preview')).toBe('preview/pwa-192x192.png');
    expect(notificationIconUrl(precached, 'preview', 'dev')).toBe('preview/pwa-192x192.png');
    expect(notificationIconUrl(precached, 'dev', 'dev')).toBe('dev/pwa-192x192.png');
  });

  it("keep the build's own icon with no choice, or one the build may not wear", () => {
    expect(notificationIconUrl(precached, null, 'preview')).toBe('preview/pwa-192x192.png');
    expect(notificationIconUrl(precached, null, 'stable')).toBe('pwa-192x192.png');
    expect(notificationIconUrl(precached, 'dev', 'preview')).toBe('preview/pwa-192x192.png');
    expect(notificationIconUrl(precached, 'preview', 'stable')).toBe('pwa-192x192.png');
  });

  it("fall back to the build's own artwork when the chosen one is not precached", () => {
    const stableMissing = precached.filter((url) => url !== 'pwa-192x192.png');
    expect(notificationIconUrl(stableMissing, 'stable', 'preview')).toBe('preview/pwa-192x192.png');
    expect(notificationIconUrl(['/preview/pwa-192x192.png'], null, 'preview')).toBe(
      '/preview/pwa-192x192.png',
    );
    expect(notificationIconUrl([], 'stable', 'preview')).toBeUndefined();
  });

  it('reach the service worker through the Cache API', async () => {
    const { caches, stores } = memoryCaches();
    vi.stubGlobal('caches', caches);
    expect(await rememberedNotificationIcon()).toBeNull();
    await rememberNotificationIcon('preview');
    expect(await rememberedNotificationIcon()).toBe('preview');
    await rememberNotificationIcon('stable');
    expect(await rememberedNotificationIcon()).toBe('stable');
    for (const store of stores.values()) for (const key of store.keys()) store.set(key, 'nonsense');
    expect(await rememberedNotificationIcon()).toBeNull();
  });

  it('leave the build icon where the Cache API is missing', async () => {
    vi.stubGlobal('caches', undefined);
    await expect(rememberNotificationIcon('stable')).resolves.toBeUndefined();
    expect(await rememberedNotificationIcon()).toBeNull();
  });
});

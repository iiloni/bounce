import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  platform: 'android',
  versionInfo: vi.fn(),
  getVersion: vi.fn(),
  install: vi.fn(),
  addListener: vi.fn(),
  checkCompatibility: vi.fn(),
  checkForWebUpdates: vi.fn(),
}));
vi.mock('@capacitor/core', () => ({
  Capacitor: { getPlatform: () => mocks.platform },
  registerPlugin: () => ({ getVersion: mocks.getVersion, install: mocks.install }),
}));
vi.mock('@capacitor/app', () => ({ App: { addListener: mocks.addListener } }));
vi.mock('./api', () => ({ api: { versionInfo: mocks.versionInfo } }));
vi.mock('./compatibility', () => ({ checkCompatibility: mocks.checkCompatibility }));
vi.mock('./webUpdates', () => ({ checkForWebUpdates: mocks.checkForWebUpdates }));

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  mocks.platform = 'android';
  mocks.getVersion.mockResolvedValue({ version: '1.2.0', channel: 'stable' });
  mocks.versionInfo.mockResolvedValue({ version: '1.3.0', channel: 'stable' });
  mocks.install.mockReset().mockResolvedValue(undefined);
  mocks.addListener.mockResolvedValue({ remove: vi.fn() });
  mocks.checkCompatibility.mockResolvedValue(undefined);
  mocks.checkForWebUpdates.mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

describe('update checks', () => {
  it('checks at launch, on return after a while and on reconnecting, until stopped', async () => {
    vi.useFakeTimers();
    mocks.platform = 'web';
    // Offline, every check fails and says nothing.
    mocks.versionInfo.mockRejectedValue(new Error('Offline'));
    mocks.checkCompatibility.mockRejectedValue(new Error('Offline'));
    mocks.checkForWebUpdates.mockRejectedValue(new Error('Offline'));
    const { watchUpdates } = await import('./updates');
    const stop = watchUpdates();
    expect(mocks.checkCompatibility).toHaveBeenCalledExactlyOnceWith(true);
    expect(mocks.checkForWebUpdates).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(0);

    // Switching windows back and forth is not worth a request each time.
    window.dispatchEvent(new Event('focus'));
    expect(mocks.checkCompatibility).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(60_000);
    window.dispatchEvent(new Event('online'));
    expect(mocks.checkCompatibility).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(mocks.checkCompatibility).toHaveBeenCalledTimes(3);

    stop();
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(mocks.checkCompatibility).toHaveBeenCalledTimes(3);
    // A browser has no native app to listen to.
    expect(mocks.addListener).not.toHaveBeenCalled();
  });

  it('checks again when the Android app returns to the foreground', async () => {
    vi.useFakeTimers();
    const remove = vi.fn();
    mocks.addListener.mockResolvedValue({ remove });
    const { watchUpdates } = await import('./updates');
    const stop = watchUpdates();
    await vi.advanceTimersByTimeAsync(60_000);
    const [event, listener] = mocks.addListener.mock.calls[0]!;
    expect(event).toBe('appStateChange');
    listener({ isActive: true });
    expect(mocks.versionInfo).toHaveBeenCalledTimes(2);
    stop();
    await vi.advanceTimersByTimeAsync(0);
    expect(remove).toHaveBeenCalled();
  });

  it('keeps what it last knew and says why when the server cannot be reached', async () => {
    const updates = await import('./updates');
    await updates.checkForUpdates();
    mocks.versionInfo.mockRejectedValueOnce(new Error('offline'));
    await updates.checkForUpdates();
    expect(await readState(updates)).toMatchObject({
      server: { version: '1.3.0', channel: 'stable' },
      error: expect.stringContaining('server version'),
    });
  });

  it('rechecks the server before installing its exact current version', async () => {
    const updates = await import('./updates');
    await updates.checkForUpdates();
    mocks.versionInfo.mockResolvedValueOnce({ version: '1.4.0', channel: 'stable' });
    await updates.installServerVersion();
    expect(mocks.install).toHaveBeenCalledWith({ version: '1.4.0', channel: 'stable' });
  });

  it('never installs when the server cannot be reached or changes channels', async () => {
    const updates = await import('./updates');
    await updates.checkForUpdates();
    mocks.versionInfo.mockRejectedValueOnce(new Error('offline'));
    await updates.installServerVersion();
    mocks.versionInfo.mockResolvedValueOnce({ version: '1.4.0-preview', channel: 'preview' });
    await updates.installServerVersion();
    expect(mocks.install).not.toHaveBeenCalled();
  });

  it('never installs an older or equal version, or onto a development build', async () => {
    const updates = await import('./updates');
    for (const server of ['1.2.0', '1.1.9']) {
      mocks.versionInfo.mockResolvedValueOnce({ version: server, channel: 'stable' });
      await updates.installServerVersion();
    }
    mocks.getVersion.mockResolvedValue({ version: '0.0.0-dev', channel: 'dev' });
    mocks.versionInfo.mockResolvedValueOnce({ version: null, channel: 'dev' });
    await updates.installServerVersion();
    expect(mocks.install).not.toHaveBeenCalled();
  });

  it('reports a failed install and lets it be tried again', async () => {
    mocks.install.mockRejectedValueOnce(new Error('The update checksum did not match. Try again.'));
    const updates = await import('./updates');
    await updates.installServerVersion();
    expect(await readState(updates)).toMatchObject({
      installing: false,
      installError: 'The update checksum did not match. Try again.',
    });
    await updates.installServerVersion();
    expect(mocks.install).toHaveBeenCalledTimes(2);
    expect((await readState(updates)).installError).toBeNull();
  });

  it('prevents duplicate install requests while a download is pending', async () => {
    const updates = await import('./updates');
    await updates.checkForUpdates();
    let finish = () => {};
    mocks.install.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const first = updates.installServerVersion();
    await vi.waitFor(() => expect(mocks.install).toHaveBeenCalledTimes(1));
    await updates.installServerVersion();
    expect(mocks.install).toHaveBeenCalledTimes(1);
    finish();
    await first;
  });

  it('does not call native code for a web client', async () => {
    mocks.platform = 'web';
    const updates = await import('./updates');
    await updates.checkForUpdates();
    expect(mocks.getVersion).not.toHaveBeenCalled();
    await updates.installServerVersion();
    expect(mocks.install).not.toHaveBeenCalled();
  });
});

/** The store's current value, read through a hook-free subscription. */
async function readState(updates: typeof import('./updates')) {
  const { renderHook } = await import('@testing-library/react');
  return renderHook(() => updates.useUpdates()).result.current;
}

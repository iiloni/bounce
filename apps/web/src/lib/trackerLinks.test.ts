import { afterEach, describe, expect, it, vi } from 'vitest';
import { notificationPath, openTrackerMessage } from './notificationLink';
import { followTrackerLinks, takeTrackerLink } from './trackerLinks';

const TRACKER = '0193a2b4-5c6d-7e8f-9a0b-1c2d3e4f5a6b';

afterEach(() => {
  window.history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
});

describe('a notification’s link', () => {
  it('opens the app as its account, on its tracker', () => {
    expect(notificationPath('user 1', TRACKER)).toBe(`/?account=user+1&tracker=${TRACKER}`);
    expect(notificationPath('user-1', null)).toBe('/?account=user-1');
    expect(notificationPath(null, null)).toBe('/');
  });

  it('opens its tracker once, leaving the rest of the address as it was', () => {
    window.history.replaceState(null, '', `/u/2/?tracker=${TRACKER}&keep=1`);
    takeTrackerLink();
    expect(window.location.pathname + window.location.search).toBe('/u/2/?keep=1');
    const open = vi.fn();
    followTrackerLinks(open)();
    expect(open).toHaveBeenCalledExactlyOnceWith(TRACKER);
    // A reload, or the page coming back, does not open it again.
    followTrackerLinks(open)();
    expect(open).toHaveBeenCalledOnce();
  });

  it('opens nothing for a link that names no tracker', () => {
    window.history.replaceState(null, '', '/?tracker=not-a-tracker');
    takeTrackerLink();
    expect(window.location.search).toBe('');
    const open = vi.fn();
    followTrackerLinks(open)();
    expect(open).not.toHaveBeenCalled();
  });

  it('opens a tracker a notification asks an open window for', () => {
    const listeners = new Set<(event: MessageEvent) => void>();
    vi.stubGlobal('navigator', {
      ...navigator,
      serviceWorker: {
        addEventListener: (_: string, listener: (event: MessageEvent) => void) =>
          listeners.add(listener),
        removeEventListener: (_: string, listener: (event: MessageEvent) => void) =>
          listeners.delete(listener),
      },
    });
    const post = (data: unknown) => {
      for (const listener of listeners) listener(new MessageEvent('message', { data }));
    };
    const open = vi.fn();
    const stop = followTrackerLinks(open);
    post(openTrackerMessage(TRACKER));
    post({ type: 'WHICH_ACCOUNT' });
    post({ type: 'OPEN_TRACKER', trackerId: 'nope' });
    expect(open).toHaveBeenCalledExactlyOnceWith(TRACKER);
    stop();
    post(openTrackerMessage(TRACKER));
    expect(open).toHaveBeenCalledOnce();
  });
});

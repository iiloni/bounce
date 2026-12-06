import { afterEach, describe, expect, it, vi } from 'vitest';
import { notificationPath, openTrackerMessage } from './notificationLink';
import { followTrackerLinks } from './trackerLinks';
import { validateTrackerSearch } from './trackerView';

const TRACKER = '0193a2b4-5c6d-7e8f-9a0b-1c2d3e4f5a6b';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a notification’s link', () => {
  it('opens the app as its account, on its tracker', () => {
    expect(notificationPath('user 1', TRACKER)).toBe(`/?account=user+1&tracker=${TRACKER}`);
    expect(notificationPath('user-1', null)).toBe('/?account=user-1');
    expect(notificationPath(null, null)).toBe('/');
  });

  it('names its tracker in the address, which opens it as the open tracker', () => {
    expect(validateTrackerSearch({ tracker: TRACKER, keep: '1' })).toEqual({ tracker: TRACKER });
    expect(validateTrackerSearch({ tracker: 'not-a-tracker' })).toEqual({});
    expect(validateTrackerSearch({})).toEqual({});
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

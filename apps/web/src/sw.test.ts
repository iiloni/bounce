import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('workbox-core', () => ({ clientsClaim: vi.fn() }));
vi.mock('workbox-precaching', () => ({
  cleanupOutdatedCaches: vi.fn(),
  createHandlerBoundToURL: vi.fn(),
  precacheAndRoute: vi.fn(),
}));
vi.mock('workbox-routing', () => ({ NavigationRoute: class {}, registerRoute: vi.fn() }));

type Listener = (event: unknown) => void;
const listeners = new Map<string, Listener>();
const scope = {
  __WB_MANIFEST: [
    { url: 'index.html', revision: '1' },
    { url: 'pwa-192x192.png', revision: '1' },
  ],
  location: new URL('https://bounce.example/'),
  addEventListener: (type: string, listener: Listener) => listeners.set(type, listener),
  skipWaiting: vi.fn(),
  registration: { showNotification: vi.fn(async () => {}) },
  clients: { matchAll: vi.fn(), openWindow: vi.fn(async () => null) },
};

/** A tab: the account it shows, which it says when the service worker asks, if it can. */
function tab(path: string, shows: string | null = null) {
  return {
    url: `https://bounce.example${path}`,
    focus: vi.fn(async () => {}),
    navigate: vi.fn(async () => null),
    postMessage: vi.fn(
      (message: { type: string }, [port]: { postMessage: (data: unknown) => void }[]) => {
        if (message.type === 'WHICH_ACCOUNT' && shows) port?.postMessage(shows);
      },
    ),
  };
}
type Tab = ReturnType<typeof tab>;

/** Delivers an event to the worker and waits for what it asked to finish. */
async function dispatch(type: string, event: object) {
  const pending: Promise<unknown>[] = [];
  listeners.get(type)?.({
    ...event,
    waitUntil: (promise: Promise<unknown>) => pending.push(promise),
  });
  await Promise.all(pending);
}
const push = (data: unknown) =>
  dispatch('push', {
    data: {
      json: () => {
        if (typeof data === 'string') throw new SyntaxError('Not JSON');
        return data;
      },
    },
  });
const click = (data: unknown) => {
  const close = vi.fn();
  return dispatch('notificationclick', { notification: { close, data } }).then(() => close);
};
function windows(...tabs: Tab[]) {
  scope.clients.matchAll.mockResolvedValue(tabs);
}

beforeAll(async () => {
  vi.stubGlobal('self', scope);
  // Port messages arrive at once, so a tab that answers does before the wait for it ends.
  vi.stubGlobal(
    'MessageChannel',
    class {
      port1: { onmessage: ((message: { data: unknown }) => void) | null } = { onmessage: null };
      port2 = { postMessage: (data: unknown) => this.port1.onmessage?.({ data }) };
    },
  );
  await import('./sw');
});
beforeEach(() => {
  scope.registration.showNotification.mockClear();
  scope.clients.openWindow.mockClear();
  windows();
});

describe('a push message', () => {
  it('shows the notification as the account it is for', async () => {
    await push({
      type: 'test',
      trackerId: null,
      title: 'Bounce notifications are on',
      body: 'Reminders will show up here.',
      userId: 'ada',
    });
    expect(scope.registration.showNotification).toHaveBeenCalledWith(
      'Bounce notifications are on',
      expect.objectContaining({
        body: 'Reminders will show up here.',
        icon: 'pwa-192x192.png',
        tag: 'bounce:ada',
        renotify: true,
        data: { trackerId: null, userId: 'ada' },
      }),
    );
  });

  it('replaces the last notification of the same tracker', async () => {
    const trackerId = '0193d4a0-0000-7000-8000-000000000001';
    await push({ title: 'Bed sheets', body: '', trackerId, userId: 'ada' });
    expect(scope.registration.showNotification).toHaveBeenCalledWith(
      'Bed sheets',
      expect.objectContaining({ tag: trackerId }),
    );
  });

  it('still shows something for a message it cannot read', async () => {
    // iOS withdraws push from a web app that shows nothing for one.
    await push('garbled');
    expect(scope.registration.showNotification).toHaveBeenCalledWith(
      'Bounce',
      expect.objectContaining({ body: '', data: { trackerId: null, userId: null } }),
    );
  });
});

describe('tapping a notification', () => {
  it('goes to the tab that shows its account', async () => {
    const bobs = tab('/u/2/settings', 'bob');
    const adas = tab('/u/1/', 'ada');
    windows(bobs, adas);
    const close = await click({ trackerId: null, userId: 'ada' });
    expect(close).toHaveBeenCalled();
    expect(adas.focus).toHaveBeenCalled();
    expect(bobs.focus).not.toHaveBeenCalled();
    expect(bobs.navigate).not.toHaveBeenCalled();
    expect(scope.clients.openWindow).not.toHaveBeenCalled();
  });

  it('opens its account in a new window, leaving another account’s tab as it is', async () => {
    const bobs = tab('/', 'bob');
    // Still loading: it cannot say whose it is.
    const loading = tab('/u/3/');
    windows(bobs, loading);
    await click({ trackerId: null, userId: 'ada' });
    expect(bobs.navigate).not.toHaveBeenCalled();
    expect(loading.navigate).not.toHaveBeenCalled();
    expect(scope.clients.openWindow).toHaveBeenCalledWith('/?account=ada');
  });

  it('uses a window at sign-in, which has nothing to lose', async () => {
    const signIn = tab('/u/2/login?redirect=%2F');
    windows(signIn);
    await click({ trackerId: null, userId: 'a/b' });
    expect(signIn.focus).toHaveBeenCalled();
    expect(signIn.navigate).toHaveBeenCalledWith('/?account=a%2Fb');
    // The page at sign-in is not asked whose it is.
    expect(signIn.postMessage).not.toHaveBeenCalled();
    expect(scope.clients.openWindow).not.toHaveBeenCalled();
  });

  it('opens the app when no window is open', async () => {
    await click({ trackerId: null, userId: 'ada' });
    expect(scope.clients.openWindow).toHaveBeenCalledWith('/?account=ada');
  });

  it('brings the app forward for a notification that names nobody', async () => {
    const open = tab('/', 'bob');
    windows(open);
    await click({ trackerId: null, userId: null });
    expect(open.focus).toHaveBeenCalled();
    expect(scope.clients.openWindow).not.toHaveBeenCalled();
    windows();
    await click(undefined);
    expect(scope.clients.openWindow).toHaveBeenCalledWith('/');
  });
});

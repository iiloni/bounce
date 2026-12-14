import { act, render, screen } from '@testing-library/react';
import type { MotionValue } from 'motion/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pageSwipePosition } from '@/lib/dockState';
import type { usePageSwipe } from '@/lib/pageSwipe';
import { MainPagePager } from './MainPagePager';

const state = vi.hoisted(() => ({
  path: '/trackers',
  controls: null as Parameters<typeof usePageSwipe>[2] | null,
  complete: null as (() => void) | null,
  navigate: vi.fn(),
  reduced: false,
  /** A route the router has started loading but not yet rendered. */
  loading: null as string | null,
  observers: [] as (() => void)[],
}));
const router = { navigate: state.navigate, subscribe: () => () => {} };

vi.mock('@tanstack/react-router', () => ({
  useRouter: () => router,
  useRouterState: ({
    select,
  }: {
    select: (value: {
      location: { pathname: string };
      resolvedLocation?: { pathname: string };
    }) => unknown;
  }) =>
    select({
      location: { pathname: state.loading ?? state.path },
      resolvedLocation: { pathname: state.path },
    }),
}));
vi.mock('@/lib/pageSwipe', async () => ({
  ...(await vi.importActual<typeof import('@/lib/pageSwipe')>('@/lib/pageSwipe')),
  usePageSwipe: (
    _surface: unknown,
    _page: unknown,
    controls: Parameters<typeof usePageSwipe>[2],
  ) => {
    state.controls = controls;
  },
}));
vi.mock('motion/react', async () => ({
  ...(await vi.importActual<typeof import('motion/react')>('motion/react')),
  useReducedMotion: () => state.reduced,
  animate: (value: MotionValue<number>, to: number, options: { onComplete?: () => void }) => {
    state.complete = () => {
      value.set(to);
      options.onComplete?.();
    };
    return { stop: vi.fn() };
  },
}));
vi.mock('@/routes/_app/-pages/TrackersPage', () => ({ default: () => <div>Trackers view</div> }));
vi.mock('@/routes/_app/-pages/PulsePage', () => ({ default: () => <div>Pulse view</div> }));
vi.mock('@/routes/_app/-pages/InsightsPage', () => ({ default: () => <div>Insights view</div> }));

beforeEach(() => {
  state.path = '/trackers';
  state.controls = null;
  state.complete = null;
  state.navigate.mockClear();
  state.reduced = false;
  state.loading = null;
  state.observers = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly callback: () => void) {}
      observe() {
        state.observers.push(this.callback);
      }
      disconnect() {
        state.observers = state.observers.filter((callback) => callback !== this.callback);
      }
    },
  );
  pageSwipePosition.set(null);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
});

describe('MainPagePager', () => {
  it('commits the route on release and keeps both pages until the spring arrives', async () => {
    const view = render(<MainPagePager swipe>Other route</MainPagePager>);
    await screen.findByText('Trackers view');
    expect(screen.queryByText('Insights view')).not.toBeInTheDocument();
    act(() => {
      state.controls?.onStart();
      state.controls?.onMove(-200);
    });
    const progress = pageSwipePosition.get();
    expect(progress?.get()).toBeCloseTo(1 + 200 / window.innerWidth);
    const incoming = await screen.findByText('Insights view');
    const outgoing = screen.getByText('Trackers view');
    act(() => state.controls?.onEnd(false, 0, -200));
    expect(state.navigate).toHaveBeenCalledExactlyOnceWith({
      to: '/insights',
      replace: true,
      resetScroll: false,
      viewTransition: false,
    });
    state.path = '/insights';
    view.rerender(<MainPagePager swipe>Other route</MainPagePager>);
    expect(pageSwipePosition.get()).toBe(progress);
    expect(progress?.get()).toBeCloseTo(1 + 200 / window.innerWidth);
    expect(screen.getByText('Insights view')).toBe(incoming);
    expect(screen.getByText('Trackers view')).toBe(outgoing);
    act(() => state.complete?.());
    expect(progress?.get()).toBe(2);
    expect(pageSwipePosition.get()).toBeNull();
    expect(screen.getByText('Insights view')).toBe(incoming);
    expect(screen.queryByText('Trackers view')).not.toBeInTheDocument();
  });

  it('lets another drag take over the spring from the committed page', async () => {
    const view = render(<MainPagePager swipe>Other route</MainPagePager>);
    await screen.findByText('Trackers view');
    act(() => {
      state.controls?.onStart();
      state.controls?.onMove(-200);
      state.controls?.onEnd(false, 0, -200);
    });
    state.path = '/insights';
    view.rerender(<MainPagePager swipe>Other route</MainPagePager>);
    const progress = pageSwipePosition.get();
    const from = progress?.get() ?? 0;
    act(() => {
      state.controls?.onStart();
      state.controls?.onMove(100);
    });
    expect(progress?.get()).toBeCloseTo(from - 100 / window.innerWidth);
    expect(screen.getByText('Trackers view')).toBeInTheDocument();
    act(() => state.controls?.onEnd(false, 0, 100 + (from - 1) * window.innerWidth));
    expect(state.navigate).toHaveBeenLastCalledWith(expect.objectContaining({ to: '/trackers' }));
  });

  it('slides a tapped tab in across the pages between, leaving the dock its own animation', async () => {
    state.path = '/';
    const view = render(<MainPagePager swipe>Other route</MainPagePager>);
    const outgoing = await screen.findByText('Pulse view');
    state.path = '/insights';
    view.rerender(<MainPagePager swipe>Other route</MainPagePager>);
    // The spring waits a frame for the pages it passes to mount.
    expect(state.complete).toBeNull();
    await screen.findByText('Insights view');
    expect(screen.getByText('Pulse view')).toBe(outgoing);
    expect(await screen.findByText('Trackers view')).toBeInTheDocument();
    expect(pageSwipePosition.get()).toBeNull();
    await act(() => new Promise(requestAnimationFrame));
    act(() => state.complete?.());
    expect(screen.getByText('Insights view')).toBeInTheDocument();
    expect(screen.queryByText('Pulse view')).not.toBeInTheDocument();
    expect(screen.queryByText('Trackers view')).not.toBeInTheDocument();
  });

  it('drops a settling swipe when another route opens instead', async () => {
    const view = render(<MainPagePager swipe>Other route</MainPagePager>);
    await screen.findByText('Trackers view');
    act(() => {
      state.controls?.onStart();
      state.controls?.onMove(-200);
    });
    await screen.findByText('Insights view');
    act(() => state.controls?.onEnd(false, 0, -200));
    const finishOldAnimation = state.complete;
    state.path = '/settings/account';
    view.rerender(<MainPagePager swipe>Other route</MainPagePager>);
    act(() => finishOldAnimation?.());
    expect(screen.getByText('Other route')).toBeInTheDocument();
    expect(state.navigate).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Insights view')).not.toBeInTheDocument();
    expect(pageSwipePosition.get()).toBeNull();
  });

  it('keeps the dock on the spring timeline until a cancelled swipe returns home', async () => {
    render(<MainPagePager swipe>Other route</MainPagePager>);
    await screen.findByText('Trackers view');
    act(() => {
      state.controls?.onStart();
      state.controls?.onMove(-200);
      state.controls?.onEnd(true, 0, -200);
    });
    const progress = pageSwipePosition.get();
    expect(progress?.get()).toBeGreaterThan(1);
    act(() => state.complete?.());
    expect(progress?.get()).toBe(1);
    expect(pageSwipePosition.get()).toBeNull();
    expect(state.navigate).not.toHaveBeenCalled();
  });

  it('slides tapped tabs where touch cannot swipe, as on a desktop or beside a tracker', async () => {
    state.path = '/';
    const view = render(<MainPagePager swipe={false}>Other route</MainPagePager>);
    const outgoing = await screen.findByText('Pulse view');
    state.path = '/trackers';
    view.rerender(<MainPagePager swipe={false}>Other route</MainPagePager>);
    await screen.findByText('Trackers view');
    await act(() => new Promise(requestAnimationFrame));
    expect(state.complete).not.toBeNull();
    expect(screen.getByText('Pulse view')).toBe(outgoing);
    act(() => state.complete?.());
    expect(screen.queryByText('Pulse view')).not.toBeInTheDocument();
    expect(screen.getByText('Trackers view')).toBeInTheDocument();
  });

  it('keeps every page passed while taps follow each other, until the last slide ends', async () => {
    state.path = '/';
    const view = render(<MainPagePager swipe={false}>Other route</MainPagePager>);
    await screen.findByText('Pulse view');
    state.path = '/trackers';
    view.rerender(<MainPagePager swipe={false}>Other route</MainPagePager>);
    await screen.findByText('Trackers view');
    await act(() => new Promise(requestAnimationFrame));
    const finishFirst = state.complete;
    state.path = '/insights';
    view.rerender(<MainPagePager swipe={false}>Other route</MainPagePager>);
    await screen.findByText('Insights view');
    expect(screen.getByText('Pulse view')).toBeInTheDocument();
    expect(screen.getByText('Trackers view')).toBeInTheDocument();
    await act(() => new Promise(requestAnimationFrame));
    // The first slide, overtaken, no longer tidies up.
    act(() => finishFirst?.());
    expect(screen.getByText('Pulse view')).toBeInTheDocument();
    act(() => state.complete?.());
    expect(screen.queryByText('Pulse view')).not.toBeInTheDocument();
    expect(screen.queryByText('Trackers view')).not.toBeInTheDocument();
    expect(screen.getByText('Insights view')).toBeInTheDocument();
  });

  it('carries a slide on at the new width when the page column narrows', async () => {
    state.path = '/';
    const view = render(<MainPagePager swipe={false}>Other route</MainPagePager>);
    await screen.findByText('Pulse view');
    state.path = '/insights';
    view.rerender(<MainPagePager swipe={false}>Other route</MainPagePager>);
    await screen.findByText('Insights view');
    await act(() => new Promise(requestAnimationFrame));
    const pager = view.container.querySelector<HTMLElement>('[data-page-pager]');
    const content = (page: string) =>
      view.container.querySelector<HTMLElement>(`[data-pager-page="${page}"] [data-page-content]`);
    if (!pager) throw new Error('No pager');
    Object.defineProperty(pager, 'clientWidth', { configurable: true, value: 400 });
    act(() => {
      for (const observe of state.observers) observe();
    });
    await act(() => new Promise(requestAnimationFrame));
    expect(content('/insights')?.style.transform).toBe('translateX(800px)');
    expect(screen.getByText('Pulse view')).toBeInTheDocument();
    act(() => state.complete?.());
    await act(() => new Promise(requestAnimationFrame));
    expect(content('/insights')?.style.transform).toBe('none');
    expect(screen.queryByText('Pulse view')).not.toBeInTheDocument();
  });

  it('turns to a tapped tab at once under a view that covers the page', async () => {
    state.path = '/';
    const view = render(
      <MainPagePager swipe={false} covered>
        Other route
      </MainPagePager>,
    );
    await screen.findByText('Pulse view');
    state.path = '/trackers';
    view.rerender(
      <MainPagePager swipe={false} covered>
        Other route
      </MainPagePager>,
    );
    await screen.findByText('Trackers view');
    await act(() => new Promise(requestAnimationFrame));
    expect(state.complete).toBeNull();
    expect(screen.queryByText('Pulse view')).not.toBeInTheDocument();
  });

  it('turns to a tapped tab at once with reduced motion', async () => {
    state.reduced = true;
    state.path = '/';
    const view = render(<MainPagePager swipe={false}>Other route</MainPagePager>);
    await screen.findByText('Pulse view');
    state.path = '/trackers';
    view.rerender(<MainPagePager swipe={false}>Other route</MainPagePager>);
    await screen.findByText('Trackers view');
    await act(() => new Promise(requestAnimationFrame));
    expect(state.complete).toBeNull();
    expect(screen.queryByText('Pulse view')).not.toBeInTheDocument();
  });

  it('sends a dragged page home when swiping stops under the finger', async () => {
    const view = render(<MainPagePager swipe>Other route</MainPagePager>);
    await screen.findByText('Trackers view');
    act(() => {
      state.controls?.onStart();
      state.controls?.onMove(-200);
    });
    const progress = pageSwipePosition.get();
    await screen.findByText('Insights view');
    view.rerender(<MainPagePager swipe={false}>Other route</MainPagePager>);
    expect(progress?.get()).toBe(1);
    expect(pageSwipePosition.get()).toBeNull();
    expect(screen.queryByText('Insights view')).not.toBeInTheDocument();
  });

  it('keeps the page on screen while the router loads another route', async () => {
    state.path = '/';
    const view = render(<MainPagePager swipe>Other route</MainPagePager>);
    const shown = await screen.findByText('Pulse view');
    // A view transition takes its picture of the page it leaves now.
    state.loading = '/settings/appearance';
    view.rerender(<MainPagePager swipe>Other route</MainPagePager>);
    expect(screen.getByText('Pulse view')).toBe(shown);
    expect(screen.queryByText('Other route')).not.toBeInTheDocument();
    state.loading = null;
    state.path = '/settings/appearance';
    view.rerender(<MainPagePager swipe>Other route</MainPagePager>);
    expect(screen.getByText('Other route')).toBeInTheDocument();
    expect(screen.queryByText('Pulse view')).not.toBeInTheDocument();
  });
});

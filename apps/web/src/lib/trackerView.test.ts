import { beforeEach, describe, expect, it, vi } from 'vitest';

type View = typeof import('./trackerView');

const A = '0190a0a0-0000-7000-8000-000000000001';
const B = '0190a0a0-0000-7000-8000-000000000002';

// Which tracker this page pushed an entry for is the module's own: each test starts afresh.
let view: View;
beforeEach(async () => {
  vi.resetModules();
  view = await import('./trackerView');
});

function connected() {
  const navigate = vi.fn();
  const back = vi.fn();
  const stop = view.connectTrackerView(navigate, back);
  return { navigate, back, stop };
}

describe('openTracker', () => {
  it('pushes an entry for the first tracker, and swaps it for another', () => {
    const { navigate } = connected();
    view.openTracker(A);
    expect(navigate).toHaveBeenLastCalledWith(A, { replace: false, resetScroll: false });
    expect(view.openTrackerId.get()).toBe(A);
    expect(view.trackerPushed()).toBe(true);

    view.openTracker(A);
    expect(navigate).toHaveBeenCalledOnce();

    view.openTracker(B);
    expect(navigate).toHaveBeenLastCalledWith(B, { replace: true, resetScroll: false });
    expect(view.openTrackerId.get()).toBe(B);
    // Back still closes it in one step.
    expect(view.trackerPushed()).toBe(true);
  });

  it('opens on connecting what was asked for before', () => {
    view.openTracker(A);
    expect(view.openTrackerId.get()).toBeNull();
    const { navigate } = connected();
    expect(navigate).toHaveBeenCalledWith(A, { replace: false, resetScroll: false });
    expect(view.openTrackerId.get()).toBe(A);
  });

  it('waits again once the shell that connected stops', () => {
    const { navigate, stop } = connected();
    stop();
    view.openTracker(A);
    expect(navigate).not.toHaveBeenCalled();
    const next = connected();
    expect(next.navigate).toHaveBeenCalledWith(A, { replace: false, resetScroll: false });
  });
});

describe('closeTracker', () => {
  it('goes back when this page pushed the tracker’s entry', () => {
    const { navigate, back } = connected();
    view.openTracker(A);
    view.openTracker(B);
    view.closeTracker();
    expect(back).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledTimes(2);
    expect(view.openTrackerId.get()).toBeNull();
    expect(view.trackerPushed()).toBe(false);
  });

  it('replaces the entry of a tracker the address opened, as a reload or a notification does', () => {
    const { navigate, back } = connected();
    // The shell mirrors the address into the store.
    view.openTrackerId.set(A);
    expect(view.trackerPushed()).toBe(false);
    view.closeTracker();
    expect(back).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(undefined, { replace: true, resetScroll: false });
    expect(view.openTrackerId.get()).toBeNull();
  });

  it('does nothing when no tracker is open', () => {
    const { navigate, back } = connected();
    view.closeTracker();
    expect(navigate).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
  });
});

describe('validateTrackerSearch', () => {
  it('keeps a tracker’s id, and drops anything else', () => {
    expect(view.validateTrackerSearch({ tracker: A })).toEqual({ tracker: A });
    expect(view.validateTrackerSearch({ tracker: 'not-an-id' })).toEqual({});
    expect(view.validateTrackerSearch({ tracker: 42 })).toEqual({});
    expect(view.validateTrackerSearch({})).toEqual({});
  });
});

describe('otherDialogOpen', () => {
  it('counts a dialog over the view, not the view itself', () => {
    const tracker = document.createElement('div');
    tracker.setAttribute('role', 'dialog');
    tracker.dataset.trackerView = '';
    document.body.append(tracker);
    expect(view.otherDialogOpen()).toBe(false);
    const sheet = document.createElement('div');
    sheet.setAttribute('role', 'dialog');
    document.body.append(sheet);
    expect(view.otherDialogOpen()).toBe(true);
    tracker.remove();
    sheet.remove();
  });
});

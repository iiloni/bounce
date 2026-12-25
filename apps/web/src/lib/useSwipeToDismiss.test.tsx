import { createEvent, fireEvent, render, screen } from '@testing-library/react';
import { motionValue } from 'motion/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { haptics } from '@/lib/haptics';
import { MAX_DRAG, touchOwnedElsewhere, useSwipeToDismiss } from './useSwipeToDismiss';

vi.mock('@/lib/haptics', () => ({ haptics: { threshold: vi.fn() } }));

afterEach(() => vi.clearAllMocks());

function sized(element: HTMLElement, scrollTop: number, scrollHeight: number) {
  Object.defineProperties(element, {
    clientHeight: { value: 100, configurable: true },
    scrollHeight: { value: scrollHeight, configurable: true },
  });
  element.scrollTop = scrollTop;
}

function setup(scrollTop: number, scrollHeight = 300) {
  const dragY = motionValue(0);
  const onDismiss = vi.fn();
  function Surface() {
    const ref = useSwipeToDismiss({ dragY, onDismiss, enabled: true });
    return <div ref={ref} data-testid="scroll-area" />;
  }
  render(<Surface />);
  const area = screen.getByTestId('scroll-area');
  sized(area, scrollTop, scrollHeight);
  return { area, dragY, onDismiss };
}

function start(area: HTMLElement) {
  fireEvent.touchStart(area, { touches: [{ clientX: 100, clientY: 200 }] });
}

function move(area: HTMLElement, delta: number, across = 0) {
  fireEvent.touchMove(area, { touches: [{ clientX: 100 + across, clientY: 200 + delta }] });
}

function end(area: HTMLElement) {
  fireEvent.touchEnd(area, { touches: [] });
}

/** A pull whose events carry their own times: `steps` are [ms since the touch, travel in px]. */
function pullTimed(area: HTMLElement, steps: [number, number][], liftedAt: number) {
  const send = (event: Event, at: number) => {
    Object.defineProperty(event, 'timeStamp', { value: 1000 + at });
    fireEvent(area, event);
  };
  const touches = (delta: number) => ({ touches: [{ clientX: 100, clientY: 200 + delta }] });
  send(createEvent.touchStart(area, touches(0)), 0);
  for (const [at, delta] of steps) send(createEvent.touchMove(area, touches(delta)), at);
  send(createEvent.touchEnd(area, { touches: [] }), liftedAt);
}

describe('swipe to dismiss', () => {
  it('attaches when a surface mounts after the first effect', () => {
    const dragY = motionValue(0);
    const onDismiss = vi.fn();
    function Surface({ mounted }: { mounted: boolean }) {
      const ref = useSwipeToDismiss({ dragY, onDismiss, enabled: true });
      return mounted ? <div ref={ref} data-testid="scroll-area" /> : null;
    }
    const view = render(<Surface mounted={false} />);
    view.rerender(<Surface mounted />);
    const area = screen.getByTestId('scroll-area');
    sized(area, 0, 100);
    start(area);
    move(area, 130);
    end(area);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it.each([
    ['down from the top', 0, 1],
    ['up from the bottom', 200, -1],
  ])('caps a %s pull and closes on release', (_, scrollTop, direction) => {
    const { area, dragY, onDismiss } = setup(scrollTop);
    start(area);
    move(area, direction * 500);
    expect(dragY.get()).toBe(direction * MAX_DRAG);

    move(area, direction * 40);
    move(area, direction * 130);
    end(area);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('keeps a short pull open', () => {
    const { area, onDismiss } = setup(0);
    start(area);
    move(area, 40);
    move(area, 40);
    end(area);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  // The last move of each is as fast as a flick: only the time before letting go differs.
  it.each([
    ['springs back from a short pull that pauses', 60, 110, 0],
    ['closes on a short flick', 60, 16, 1],
    ['closes on a long pull that pauses', 150, 110, 1],
  ])('%s', (_, distance, pause, closed) => {
    const { area, onDismiss } = setup(0);
    pullTimed(
      area,
      [
        [16, distance - 24],
        [32, distance - 12],
        [48, distance],
      ],
      48 + pause,
    );
    expect(onDismiss).toHaveBeenCalledTimes(closed);
  });

  it.each([
    ['down while scrolled', 100, 140],
    ['up while scrolled', 100, -140],
    ['up from the top', 0, -140],
    ['down from the bottom', 200, 140],
  ])('leaves scrolling alone for %s', (_, scrollTop, delta) => {
    const { area, dragY, onDismiss } = setup(scrollTop);
    start(area);
    move(area, delta);
    end(area);
    expect(dragY.get()).toBe(0);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('leaves a sideways swipe to the pager', () => {
    const { area, dragY, onDismiss } = setup(0);
    start(area);
    move(area, 20, 60);
    move(area, 150, 80);
    end(area);
    expect(dragY.get()).toBe(0);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('lets a scroller inside the surface scroll first', () => {
    const dragY = motionValue(0);
    const onDismiss = vi.fn();
    function Surface() {
      const ref = useSwipeToDismiss({ dragY, onDismiss, enabled: true });
      return (
        <div ref={ref} data-testid="scroll-area">
          <div data-testid="inner" style={{ overflowY: 'auto' }}>
            <span data-testid="row">Row</span>
          </div>
        </div>
      );
    }
    render(<Surface />);
    sized(screen.getByTestId('scroll-area'), 0, 100);
    const inner = screen.getByTestId('inner');
    sized(inner, 50, 300);
    const row = screen.getByTestId('row');
    start(row);
    move(row, 150);
    end(row);
    expect(onDismiss).not.toHaveBeenCalled();

    inner.scrollTop = 0;
    start(row);
    move(row, 150);
    end(row);
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  it('does not dismiss when a touch is canceled', () => {
    const { area, onDismiss } = setup(0);
    start(area);
    move(area, 150);
    fireEvent.touchCancel(area, { touches: [] });
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('triggers threshold haptic once on crossing and on fling dismissal', () => {
    const { area, onDismiss } = setup(0);
    start(area);
    move(area, 150);
    expect(haptics.threshold).toHaveBeenCalledTimes(1);
    // Retreating back below the threshold does not fire a second haptic.
    move(area, 40);
    expect(haptics.threshold).toHaveBeenCalledTimes(1);
    move(area, 40);
    end(area);
    expect(onDismiss).not.toHaveBeenCalled();

    // A quick fling below the distance threshold still fires threshold haptic on dismiss.
    vi.clearAllMocks();
    start(area);
    move(area, 60);
    end(area);
    expect(onDismiss).toHaveBeenCalledOnce();
    expect(haptics.threshold).toHaveBeenCalledTimes(1);
  });

  it('ignores touches rejected by canStart', () => {
    const dragY = motionValue(0);
    const onDismiss = vi.fn();
    function Guarded() {
      const ref = useSwipeToDismiss({ dragY, onDismiss, enabled: true, canStart: () => false });
      return <div ref={ref} data-testid="scroll-area" />;
    }
    render(<Guarded />);
    const area = screen.getByTestId('scroll-area');
    start(area);
    move(area, 150);
    end(area);
    expect(dragY.get()).toBe(0);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('does nothing while disabled', () => {
    const dragY = motionValue(0);
    const onDismiss = vi.fn();
    function Off() {
      const ref = useSwipeToDismiss({ dragY, onDismiss, enabled: false });
      return <div ref={ref} data-testid="scroll-area" />;
    }
    render(<Off />);
    const area = screen.getByTestId('scroll-area');
    start(area);
    move(area, 150);
    end(area);
    expect(onDismiss).not.toHaveBeenCalled();
  });
});

describe('touchOwnedElsewhere', () => {
  /** Whether a touch on the target would be left alone by a pull of the surface around it. */
  function owned() {
    const surface = screen.getByTestId('surface');
    let result: boolean | undefined;
    const listen = (event: Event) => {
      result = touchOwnedElsewhere(event as TouchEvent);
    };
    surface.addEventListener('touchstart', listen);
    screen.getByTestId('target').dispatchEvent(new Event('touchstart', { bubbles: true }));
    surface.removeEventListener('touchstart', listen);
    return result;
  }

  it.each([
    ['a field', <input key="input" data-testid="target" />],
    [
      'an editor',
      <div key="editor" data-testid="target" contentEditable suppressContentEditableWarning />,
    ],
    [
      'a control that takes its own drags',
      <div key="dial" data-testid="target" style={{ touchAction: 'none' }} />,
    ],
    ['something marked', <div key="marked" data-no-pull="" data-testid="target" />],
  ])('leaves %s alone', (_, child) => {
    render(<div data-testid="surface">{child}</div>);
    expect(owned()).toBe(true);
  });

  it.each([
    ['nothing', null, false],
    ['a tracker view', <div key="view" role="dialog" data-tracker-view="" />, false],
    ['a sheet', <div key="sheet" role="dialog" />, true],
    ['a menu', <div key="menu" role="menu" />, true],
    ['the Settings picker', <nav key="picker" data-blocks-pull="" />, true],
  ])('with %s open over the page', (_, overlay, expected) => {
    render(
      <>
        <div data-testid="surface">
          <p data-testid="target">Text</p>
        </div>
        {overlay}
      </>,
    );
    expect(owned()).toBe(expected);
  });
});

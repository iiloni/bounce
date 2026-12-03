import type { Priority, TrackerStatus } from '@bounce/shared';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { DueLineMeter } from './DueLineMeter';

const motion = vi.hoisted(() => ({ reduced: false }));
vi.mock('motion/react', async (original) => ({
  ...(await original<typeof import('motion/react')>()),
  useReducedMotion: () => motion.reduced,
}));

beforeEach(() => {
  motion.reduced = false;
});

interface Shown {
  status: TrackerStatus;
  lead?: number;
  severity?: number;
  priority?: Priority;
  resetting?: boolean;
}

const element = ({ status, lead = 0, severity = 0, priority = 'normal', resetting }: Shown) => (
  <DueLineMeter
    status={status}
    lead={lead}
    severity={severity}
    priority={priority}
    resetting={resetting}
  />
);

function show(props: Shown) {
  const view = render(element(props));
  const meter = screen.getByRole('img');
  const part = (name: string) => meter.querySelector<HTMLElement>(`[${name}]`);
  return { ...view, meter, part };
}

/** The scale motion has put on an element, from its transform. */
function scaleOf(element: HTMLElement | null) {
  const transform = element?.style.transform ?? '';
  if (transform === '' || transform === 'none') return 1;
  const match = /scaleX\(([-\d.e]+)\)/.exec(transform);
  return match ? Number(match[1]) : 1;
}

describe('each state', () => {
  it('fills the lead side faint while fresh, ending at the due line at 40%', () => {
    const { meter, part } = show({ status: 'fresh', lead: 0.9 });
    expect(meter).toHaveAccessibleName('Meter: well before the due line');
    expect(part('data-due-line')).toHaveStyle({ left: '40%' });
    const lead = part('data-meter-lead');
    expect(lead).toHaveStyle({ width: '40%', height: '4px' });
    expect(scaleOf(lead)).toBeCloseTo(0.9);
    expect(part('data-meter-lead-full')).toHaveStyle({ opacity: '0' });
    expect(scaleOf(part('data-meter-severity'))).toBe(0);
    expect(part('data-marker')).toBeNull();
  });

  it('draws the lead side in full cobalt as it falls toward due', () => {
    const { meter, part } = show({ status: 'comingUp', lead: 0.3 });
    expect(meter).toHaveAccessibleName('Meter: nearing the due line');
    expect(scaleOf(part('data-meter-lead'))).toBeCloseTo(0.3);
    expect(part('data-meter-lead-full')).toHaveStyle({ opacity: '1' });
  });

  it('puts a diamond on the due line on the due date', () => {
    const { meter, part } = show({ status: 'dueToday' });
    expect(meter).toHaveAccessibleName('Meter: at the due line');
    expect(part('data-marker')).toHaveAttribute('data-marker', 'diamond');
    expect(part('data-marker')).toHaveStyle({ left: '40%' });
    expect(scaleOf(part('data-meter-lead'))).toBe(0);
  });

  it('grows a thick severity fill right from the due line when overdue', () => {
    const { meter, part } = show({ status: 'overdue', severity: 0.5 });
    expect(meter).toHaveAccessibleName('Meter: past the due line');
    const fill = part('data-meter-severity');
    expect(fill).toHaveStyle({ left: '40%', width: '60%', height: '8px' });
    expect(scaleOf(fill)).toBeCloseTo(0.5);
    expect(fill).toHaveAttribute('data-tone', 'raised');
    expect(part('data-marker')).toBeNull();
  });

  it('keeps the severity fill when missed, with a crossed circle, never grayed out', () => {
    const { meter, part } = show({ status: 'missed', severity: 0.9 });
    expect(meter).toHaveAccessibleName('Meter: occurrence missed, well past the due line');
    expect(part('data-marker')).toHaveAttribute('data-marker', 'crossedCircle');
    expect(scaleOf(part('data-meter-severity'))).toBeCloseTo(0.9);
    expect(part('data-meter-severity')).toHaveAttribute('data-tone', 'severe');
  });

  it('draws a dashed track, with no due line or fill, while nothing was logged', () => {
    const { meter, part } = show({ status: 'neverLogged' });
    expect(meter).toHaveAccessibleName('Meter: nothing logged yet');
    expect(part('data-meter-track')).toHaveAttribute('data-meter-track', 'dashed');
    expect(part('data-due-line')).toBeNull();
    expect(part('data-meter-lead')).toBeNull();
    expect(part('data-meter-severity')).toBeNull();
  });

  it('softens or strengthens the severity color by priority, without saying so', () => {
    const tone = (priority: Priority) => {
      const { part, unmount } = show({ status: 'overdue', severity: 0.3, priority });
      const value = part('data-meter-severity')?.getAttribute('data-tone');
      unmount();
      return value;
    };
    expect([tone('low'), tone('normal'), tone('high')]).toEqual(['calm', 'raised', 'severe']);
    expect(document.body).not.toHaveTextContent(/priority|urgent|%/i);
  });
});

describe('the reset', () => {
  it('retracts the severity, then springs the lead back to full and settles to faint', async () => {
    const { meter, part, rerender } = show({ status: 'overdue', severity: 0.8 });
    const steps: string[] = [];
    const observer = new MutationObserver(() => {
      const step = meter.dataset.reset;
      if (step && steps.at(-1) !== step) steps.push(step);
    });
    observer.observe(meter, { attributes: true, attributeFilter: ['data-reset'] });

    rerender(element({ status: 'fresh', lead: 1, resetting: true }));
    // The severity side keeps its color while it goes.
    expect(part('data-meter-severity')).toHaveAttribute('data-tone', 'severe');
    // The lead side waits for the retract, though the new state came with the reset's start.
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(meter.dataset.reset).toBe('retract');
    expect(scaleOf(part('data-meter-lead'))).toBeLessThan(0.01);
    await waitFor(() => expect(meter.dataset.reset).toBeUndefined(), { timeout: 4000 });
    observer.disconnect();

    expect(steps).toEqual(['retract', 'refill', 'settle']);
    expect(scaleOf(part('data-meter-severity'))).toBe(0);
    expect(scaleOf(part('data-meter-lead'))).toBeCloseTo(1);
    expect(part('data-meter-lead-full')).toHaveStyle({ opacity: '0' });
  });

  it('only refills an on-time completion, which has no severity to retract', async () => {
    const { meter, rerender } = show({ status: 'comingUp', lead: 0.2 });
    const steps: string[] = [];
    const observer = new MutationObserver(() => {
      if (meter.dataset.reset) steps.push(meter.dataset.reset);
    });
    observer.observe(meter, { attributes: true, attributeFilter: ['data-reset'] });
    rerender(element({ status: 'fresh', lead: 1, resetting: true }));
    await waitFor(() => expect(meter.dataset.reset).toBeUndefined(), { timeout: 4000 });
    observer.disconnect();
    expect(steps[0]).toBe('refill');
    expect(steps).not.toContain('retract');
  });

  it('plays nothing for a change that is not a reset', async () => {
    const { meter, rerender } = show({ status: 'overdue', severity: 0.5 });
    rerender(element({ status: 'overdue', severity: 0.6 }));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(meter.dataset.reset).toBeUndefined();
  });

  it('crossfades from the old meter to the new one with reduced motion', async () => {
    motion.reduced = true;
    const { meter, rerender } = show({ status: 'overdue', severity: 0.8 });
    rerender(element({ status: 'overdue', severity: 0.8, resetting: true }));
    rerender(element({ status: 'fresh', lead: 1, resetting: true }));
    expect(meter.dataset.reset).toBe('crossfade');
    const fading = meter.querySelector('[data-meter-fading]');
    expect(fading?.querySelector('[data-meter-severity]')).toHaveAttribute('data-tone', 'severe');
    await waitFor(() => expect(meter.querySelector('[data-meter-fading]')).toBeNull());
    expect(meter.dataset.reset).toBeUndefined();
    // The new state is drawn at once, with no spring.
    expect(scaleOf(meter.querySelector('[data-meter-lead]'))).toBe(1);
  });

  it('jumps without a crossfade under reduced motion when it is not a reset', async () => {
    motion.reduced = true;
    const { meter, rerender } = show({ status: 'overdue', severity: 0.4 });
    rerender(element({ status: 'overdue', severity: 0.6 }));
    expect(meter.querySelector('[data-meter-fading]')).toBeNull();
    expect(meter.dataset.reset).toBeUndefined();
    // Motion draws a changed style on its next frame.
    await waitFor(() =>
      expect(scaleOf(meter.querySelector('[data-meter-severity]'))).toBeCloseTo(0.6),
    );
  });
});

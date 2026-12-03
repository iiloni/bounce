import { type TrackerStatus, trackerState } from '@bounce/shared';
import { describe, expect, it } from 'vitest';
import { completion, monthlyTracker, relativeTracker } from '@/test/trackers';
import {
  DUE_LINE,
  LEAD_THICKNESS_PX,
  leadStrength,
  markerOf,
  meterFollow,
  meterPhrase,
  resetHoldMs,
  resetMotion,
  SEVERITY_THICKNESS_PX,
  severityTone,
} from './meter';
import { springs } from './motion';
import { emphasisOf } from './pulse';

const TODAY = '2026-12-03';

it('keeps its geometry in named constants: the due line at 40%, a thin and a thick fill', () => {
  expect(DUE_LINE).toBe(0.4);
  expect(LEAD_THICKNESS_PX).toBe(6);
  expect(SEVERITY_THICKNESS_PX).toBe(12);
});

it('marks a miss with a crossed circle, and nothing else', () => {
  const statuses: TrackerStatus[] = [
    'fresh',
    'comingUp',
    'dueToday',
    'overdue',
    'missed',
    'neverLogged',
  ];
  expect(statuses.map(markerOf)).toEqual([null, null, null, null, 'crossedCircle', null]);
});

it('draws the lead side faint while fresh and full cobalt as it nears due', () => {
  expect(leadStrength('fresh')).toBe(0);
  expect(leadStrength('comingUp')).toBe(1);
});

describe('the severity ramp', () => {
  it('rises with severity, and keeps its strongest step for severe cards', () => {
    expect(severityTone(0.1, 'normal')).toBe('calm');
    expect(severityTone(0.4, 'normal')).toBe('raised');
    expect(severityTone(0.9, 'normal')).toBe('severe');
  });

  it('is softened by low priority and strengthened by high, as the card is', () => {
    expect(severityTone(0.3, 'low')).toBe('calm');
    expect(severityTone(0.3, 'normal')).toBe('raised');
    expect(severityTone(0.3, 'high')).toBe('severe');
    expect(severityTone(0.9, 'low')).toBe('raised');
    for (const severity of [0, 0.15, 0.3, 0.5, 0.7, 1]) {
      for (const priority of ['low', 'normal', 'high'] as const) {
        expect(severityTone(severity, priority)).toBe(emphasisOf({ priority }, { severity }));
      }
    }
  });
});

describe('the meter in words', () => {
  const phrase = (status: TrackerStatus, severity = 0) =>
    meterPhrase({ status, lead: 0, severity });

  it('has a phrase for every state', () => {
    expect(phrase('fresh')).toBe('Meter: well before the due line');
    expect(phrase('comingUp')).toBe('Meter: nearing the due line');
    expect(phrase('dueToday')).toBe('Meter: at the due line');
    expect(phrase('overdue', 0.1)).toBe('Meter: a little past the due line');
    expect(phrase('overdue', 0.5)).toBe('Meter: past the due line');
    expect(phrase('overdue', 0.9)).toBe('Meter: well past the due line');
    expect(phrase('missed', 0.9)).toBe('Meter: occurrence missed, well past the due line');
    expect(phrase('neverLogged')).toBe('Meter: nothing logged yet');
  });

  it('never calls escalation priority or urgent, and never gives a number', () => {
    for (const status of ['overdue', 'missed'] as const) {
      for (const severity of [0.05, 0.5, 1]) {
        expect(phrase(status, severity)).not.toMatch(/priority|urgent|\d/i);
      }
    }
  });

  it('reads an engine state as it is', () => {
    const rent = monthlyTracker('Rent', [1], '2026-10-01');
    const state = trackerState(rent, [completion(rent.id, '2026-10-01', '2026-10-01')], TODAY);
    expect(state.status).toBe('overdue');
    expect(meterPhrase(state)).toMatch(/^Meter: (a little |well )?past the due line$/);
    const sheets = relativeTracker('Bed sheets', 14);
    expect(meterPhrase(trackerState(sheets, [completion(sheets.id, TODAY)], TODAY))).toBe(
      'Meter: well before the due line',
    );
  });
});

describe('the reset', () => {
  it('uses the shared springs with no bounce, so a fill never overshoots what it measures', () => {
    expect(resetMotion.retract).toMatchObject({
      type: 'spring',
      visualDuration: springs.snappy.visualDuration,
      bounce: 0,
    });
    expect(resetMotion.refill).toMatchObject({
      type: 'spring',
      visualDuration: springs.smooth.visualDuration,
      bounce: 0,
    });
    expect(meterFollow).toBe(resetMotion.refill);
  });

  it('holds a card until the refill lands, or for the crossfade with reduced motion', () => {
    expect(resetHoldMs(false)).toBeCloseTo(
      (springs.snappy.visualDuration + springs.smooth.visualDuration) * 1000,
    );
    expect(resetHoldMs(true)).toBe(resetMotion.crossfade.duration * 1000);
    expect(resetHoldMs(true)).toBeLessThan(resetHoldMs(false));
  });
});

import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { formatTime, nextMidnight, TICK_MS, useMinute, useToday } from './clock';

beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  });
});
afterEach(() => {
  vi.useRealTimers();
  localStorage.clear();
});

describe('the home’s date', () => {
  it('turns over at the home’s midnight, not the device’s', () => {
    // 23:59 in Kathmandu (UTC+5:45) is 18:14 UTC.
    vi.setSystemTime(new Date('2026-12-03T18:14:00.000Z'));
    const { result } = renderHook(() => useToday('Asia/Kathmandu'));
    expect(result.current).toBe('2026-12-03');
    act(() => vi.advanceTimersByTime(59_000));
    expect(result.current).toBe('2026-12-03');
    act(() => vi.advanceTimersByTime(2_000));
    expect(result.current).toBe('2026-12-04');
  });

  it('is read again when the page is shown, after timers slept', () => {
    vi.setSystemTime(new Date('2026-12-03T12:00:00.000Z'));
    const { result } = renderHook(() => useToday('UTC'));
    // A day passes with the tab hidden, its timers held back.
    vi.setSystemTime(new Date('2026-12-04T12:00:00.000Z'));
    expect(result.current).toBe('2026-12-03');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current).toBe('2026-12-04');
  });

  it('is read again on focus', () => {
    vi.setSystemTime(new Date('2026-12-03T12:00:00.000Z'));
    const { result } = renderHook(() => useToday('UTC'));
    vi.setSystemTime(new Date('2026-12-05T12:00:00.000Z'));
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(result.current).toBe('2026-12-05');
  });

  it('finds midnight on a day the clocks skip it', () => {
    // Santiago starts summer time at midnight: the day begins at 01:00.
    expect(nextMidnight('2026-09-05', 'America/Santiago').toISOString()).toBe(
      '2026-09-06T04:00:00.000Z',
    );
  });
});

it('ticks by the minute', () => {
  vi.setSystemTime(new Date('2026-12-03T12:00:30.000Z'));
  const { result } = renderHook(() => useMinute());
  const first = result.current;
  expect(first).toBe(Date.parse('2026-12-03T12:00:00.000Z'));
  act(() => vi.advanceTimersByTime(TICK_MS));
  expect(result.current).toBe(first + TICK_MS);
});

it('writes times as the clock setting says, in a zone', () => {
  const at = new Date('2026-12-03T17:05:00.000Z');
  localStorage.setItem('bounce-clock', JSON.stringify('24'));
  expect(formatTime(at, 'UTC')).toBe('17:05');
  localStorage.setItem('bounce-clock', JSON.stringify('12'));
  expect(formatTime(at, 'Asia/Kathmandu')).toMatch(/^10:50\s?PM$/);
});

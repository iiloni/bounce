import { addDays, type CalendarDate, dateInZone, instantInZone } from '@bounce/shared';
import { App } from '@capacitor/app';
import type { PluginListenerHandle } from '@capacitor/core';
import { Capacitor } from '@capacitor/core';
import { useEffect, useSyncExternalStore } from 'react';
import { z } from 'zod';
import { readPreference, usePersistentState } from './storage';
import { createStore } from './store';

/*
 * Times of day, as Catch writes them.
 */

export const CLOCK_KEY = 'bounce-clock';

const clockPreferenceSchema = z.enum(['auto', '12', '24']);
export type ClockPreference = z.infer<typeof clockPreferenceSchema>;

const SYSTEM_KEY = 'bounce-system-clock';

/**
 * How this device writes times of day. A page cannot read the system's 12 or 24 hour switch,
 * only what the browser's language defaults to, so the choice is the user's (Appearance's Time
 * format). The Android app can read the switch, and Automatic follows it there.
 */
export function useClockPreference() {
  return usePersistentState(CLOCK_KEY, clockPreferenceSchema, 'auto');
}

const storedPreference = (): ClockPreference =>
  readPreference(CLOCK_KEY, clockPreferenceSchema, 'auto');

function storedSystem(): boolean | null {
  try {
    const stored = localStorage.getItem(SYSTEM_KEY);
    return stored === '12' ? true : stored === '24' ? false : null;
  } catch {
    return null;
  }
}

// Remembered, so times are written right from the first frame of the next launch.
const systemHour12 = createStore<boolean | null>(storedSystem());

/** The Android app reports the system's switch at launch and whenever it comes back. */
export function setSystemHour12(hour12: boolean) {
  try {
    localStorage.setItem(SYSTEM_KEY, hour12 ? '12' : '24');
  } catch {
    // Storage is full or unavailable; the value still holds for this launch.
  }
  systemHour12.set(hour12);
}

const localeHour12 = () =>
  new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12 === true;

/**
 * Whether hours run 1 to 12 with AM and PM. A component that writes times calls it to redraw
 * when the setting changes.
 */
export function useHour12() {
  const [preference] = useClockPreference();
  const system = systemHour12.use();
  return preference === 'auto' ? (system ?? localeHour12()) : preference === '12';
}

const formats = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone?: string) {
  const stored = storedPreference();
  const system = systemHour12.get();
  const preference = stored === 'auto' && system !== null ? (system ? '12' : '24') : stored;
  // The zone is part of a formatter, and a phone can change zone while the app stays open.
  const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  const key = `${preference}:${zone}`;
  let found = formats.get(key);
  if (!found) {
    found = new Intl.DateTimeFormat(undefined, {
      timeStyle: 'short',
      timeZone: zone,
      ...(preference === '12' && { hour12: true }),
      ...(preference === '24' && { hourCycle: 'h23' as const }),
    });
    formats.set(key, found);
  }
  return found;
}

/**
 * A time of day as the clock setting writes it: "8:00 AM" or "08:00". In the device's zone, or
 * in `timeZone`, such as the home's.
 */
export const formatTime = (date: Date, timeZone?: string) => formatter(timeZone).format(date);

/** A time of day (`HH:MM`) as the clock setting writes it: "8:00 AM" or "08:00". */
export function formatTimeOfDay(time: string) {
  const [hour = 0, minute = 0] = time.split(':').map(Number);
  return formatter('UTC').format(Date.UTC(2000, 0, 1, hour, minute));
}

/*
 * The clock pages read the date from. What a tracker shows changes with the date, and nothing
 * stored changes with it (ADR 0006), so a page that shows dates looks at the clock now and then,
 * whenever the app comes back, and at the home's midnight.
 */

/** How often an open page looks at the clock. */
export const TICK_MS = 60_000;

/** Lands a moment after midnight, so the date read then is already the new one. */
const MIDNIGHT_MARGIN_MS = 250;

const now = createStore(Date.now());

/** Reads the clock again. Pages that show dates redraw if what they show of it changed. */
export function refreshClock() {
  now.set(Date.now());
}

function watch() {
  const interval = window.setInterval(refreshClock, TICK_MS);
  const shown = () => {
    if (document.visibilityState === 'visible') refreshClock();
  };
  document.addEventListener('visibilitychange', shown);
  window.addEventListener('focus', refreshClock);
  window.addEventListener('pageshow', refreshClock);
  // A WebView can stay visible to itself while Android has the app in the background.
  let native: Promise<PluginListenerHandle> | null = null;
  if (Capacitor.isNativePlatform()) {
    native = App.addListener('appStateChange', ({ isActive }) => {
      if (isActive) refreshClock();
    });
  }
  return () => {
    window.clearInterval(interval);
    document.removeEventListener('visibilitychange', shown);
    window.removeEventListener('focus', refreshClock);
    window.removeEventListener('pageshow', refreshClock);
    void native?.then((handle) => handle.remove()).catch(() => {});
  };
}

let watchers = 0;
let unwatch: (() => void) | null = null;

function subscribe(listener: () => void) {
  const unsubscribe = now.subscribe(listener);
  watchers += 1;
  if (watchers === 1) {
    // What happened while nobody was looking.
    refreshClock();
    unwatch = watch();
  }
  return () => {
    unsubscribe();
    watchers -= 1;
    if (watchers === 0) {
      unwatch?.();
      unwatch = null;
    }
  };
}

/** The instant the home's next date starts. */
export function nextMidnight(today: CalendarDate, zone: string): Date {
  return instantInZone(addDays(today, 1), '00:00', zone);
}

/**
 * The home's date, which redraws the component when it changes: on a tick, when the app comes
 * back, and at the home's midnight. Between them the component is left alone.
 */
export function useToday(zone: string): CalendarDate {
  const today = useSyncExternalStore(subscribe, () => dateInZone(now.get(), zone));
  useEffect(() => {
    const wait = nextMidnight(today, zone).getTime() - Date.now() + MIDNIGHT_MARGIN_MS;
    const timer = window.setTimeout(refreshClock, Math.max(MIDNIGHT_MARGIN_MS, wait));
    return () => window.clearTimeout(timer);
  }, [today, zone]);
  return today;
}

/** The clock to the minute, for what changes within a day, such as whether a reminder is ahead. */
export function useMinute(): number {
  return useSyncExternalStore(subscribe, () => Math.floor(now.get() / TICK_MS) * TICK_MS);
}

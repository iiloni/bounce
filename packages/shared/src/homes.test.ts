import { afterEach, describe, expect, it, vi } from 'vitest';
import { deviceTimeZone, timeZoneSchema } from './homes';

afterEach(() => vi.restoreAllMocks());

describe('time zones', () => {
  it.each([
    'UTC',
    'Europe/Berlin',
    'America/Argentina/Buenos_Aires',
    'Asia/Kathmandu',
    'Asia/Calcutta',
    'Pacific/Chatham',
    'Etc/GMT+12',
  ])('accepts %s', (zone) => {
    expect(timeZoneSchema.parse(zone)).toBe(zone);
  });

  it.each([
    '',
    ' ',
    'Mars/Olympus',
    'Etc/Unknown',
    '+05:30',
    '-0800',
    'Europe/Berlin ',
    'Europe/Berlin; DROP TABLE homes',
    '../../etc/passwd',
    'x'.repeat(65),
  ])('refuses %j', (zone) => {
    expect(timeZoneSchema.safeParse(zone).success).toBe(false);
  });

  it('names no zone for a device that reports none it can use', () => {
    expect(deviceTimeZone()).not.toBeNull();
    for (const timeZone of [undefined, 'Etc/Unknown', '+03:00']) {
      vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
        timeZone,
      } as Intl.ResolvedDateTimeFormatOptions);
      expect(deviceTimeZone()).toBeNull();
    }
  });
});

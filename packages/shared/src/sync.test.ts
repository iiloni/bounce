import { describe, expect, it } from 'vitest';
import { parseTimestamptz, timestampSchema } from './sync';

describe('parseTimestamptz', () => {
  it.each([
    ['2026-10-14 09:30:00.123456+00', '2026-10-14T09:30:00.123Z'],
    ['2026-10-14 09:30:00+00', '2026-10-14T09:30:00.000Z'],
    ['2026-10-14 09:30:00.5-03:30', '2026-10-14T13:00:00.500Z'],
    ['2026-10-14 09:30:00.12+0545', '2026-10-14T03:45:00.120Z'],
    ['2026-10-14T09:30:00.123Z', '2026-10-14T09:30:00.123Z'],
  ])('reads %s', (printed, iso) => {
    expect(parseTimestamptz(printed)).toBe(iso);
    expect(timestampSchema.safeParse(iso).success).toBe(true);
  });
});

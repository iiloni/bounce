import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseTimestamptz, timestampSchema, txidResponseSchema } from './sync';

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

describe('the answer to a write that was applied already', () => {
  const answer = { txid: null, appliedTxid: 7 };

  it('reads as it did in an app from before `appliedTxid`', () => {
    const older = z.object({ txid: z.number().int().nullable() });
    expect(older.parse(answer)).toEqual({ txid: null });
  });

  it('reads from a server that does not send it', () => {
    expect(txidResponseSchema.parse({ txid: null })).toEqual({ txid: null });
    expect(txidResponseSchema.parse(answer)).toEqual(answer);
  });
});

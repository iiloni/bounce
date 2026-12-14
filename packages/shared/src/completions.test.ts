import { describe, expect, it } from 'vitest';
import { completionSchema, createCompletionSchema, updateCompletionSchema } from './completions';

const id = '01980000-0000-7000-8000-000000000001';
const dates = {
  completedAt: '2026-11-30T09:00:00.000Z',
  timeKnown: true,
  completedOn: '2026-11-30',
  zone: 'Asia/Kathmandu',
};
const created = { id, ...dates, initial: false, kind: 'complete', note: null };
const row = {
  ...created,
  trackerId: id,
  dueOn: '2026-11-29',
  outsideWindow: false,
  completedBy: 'user-1',
  createdAt: dates.completedAt,
};

describe('completions', () => {
  it('are read as they are stored', () => {
    expect(completionSchema.parse(row)).toEqual(row);
    // A target may be outside the years a date is picked in, and a zone newer than the device.
    const odd = { ...row, dueOn: '3002-09-25', zone: 'Mars/Olympus', completedBy: null };
    expect(completionSchema.parse(odd)).toEqual(odd);
    expect(completionSchema.parse({ ...row, dueOn: null }).dueOn).toBeNull();
  });

  it('are made from what a client sets, and nothing more', () => {
    expect(createCompletionSchema.parse({ ...row, restores: id.toUpperCase() })).toEqual({
      ...created,
      restores: id,
    });
    expect(createCompletionSchema.parse({ ...created, note: '  Both\u0000 sides ' }).note).toBe(
      'Both sides',
    );
  });

  it.each([
    [{ id: 'one' }],
    [{ completedAt: '2026-11-30' }],
    [{ completedAt: '1900-01-01T23:59:59.999Z' }],
    [{ completedAt: '2999-12-31T00:00:00.000Z' }],
    [{ completedOn: '2026-11-31' }],
    [{ completedOn: '3000-01-01' }],
    [{ zone: '' }],
    [{ zone: 'Mars/Olympus' }],
    [{ timeKnown: 1 }],
    [{ initial: null }],
    [{ note: undefined }],
    [{ note: 'x'.repeat(501) }],
    [{ restores: null }],
  ])('refuse %j', (changes) => {
    expect(createCompletionSchema.safeParse({ ...created, ...changes }).success).toBe(false);
  });
});

describe('completion updates', () => {
  it.each([
    [dates],
    [{ note: null }],
    [{ note: 'Quick' }],
    [{ ...dates, timeKnown: false, note: 'Quick' }],
  ])('carry the dates as one, the note, or both: %j', (changes) => {
    expect(updateCompletionSchema.parse(changes)).toEqual(changes);
  });

  it.each([
    [{}],
    [{ completedOn: dates.completedOn }],
    [{ ...dates, zone: undefined }],
    [{ note: 'Quick', timeKnown: false }],
    [{ initial: true }],
    [{ dueOn: null }],
    [{ outsideWindow: true }],
    [{ ...dates, id }],
    [{ note: 'Quick', trackerId: id }],
    [{ note: 'Quick', restores: id }],
  ])('refuse %j', (changes) => {
    expect(updateCompletionSchema.safeParse(changes).success).toBe(false);
  });
});

describe('uses', () => {
  it('are completions of their own kind, which is the tracker done unless said', () => {
    expect(createCompletionSchema.parse({ ...created, kind: 'use' }).kind).toBe('use');
    const { kind: _, ...older } = created;
    expect(createCompletionSchema.parse(older).kind).toBe('complete');
    expect(completionSchema.parse({ ...row, kind: undefined }).kind).toBe('complete');
  });

  it('are never the Last Done entry, nor of another kind', () => {
    expect(
      createCompletionSchema.safeParse({ ...created, kind: 'use', initial: true }).success,
    ).toBe(false);
    expect(createCompletionSchema.safeParse({ ...created, kind: 'replace' }).success).toBe(false);
  });
});

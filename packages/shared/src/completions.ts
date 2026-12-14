import { z } from 'zod';
import { calendarDateSchema } from './engine/dates';
import { completionKindSchema } from './engine/usage';
import { timeZoneSchema } from './homes';
import { idSchema, timestampSchema } from './sync';
import { shortTextSchema } from './text';

/** A day inside the years a date may be in, so that it has one in every zone. */
const FIRST_INSTANT = Date.UTC(1900, 0, 2);
const LAST_INSTANT = Date.UTC(2999, 11, 30);

const instantSchema = timestampSchema.refine((value) => {
  const instant = Date.parse(value);
  return instant >= FIRST_INSTANT && instant <= LAST_INSTANT;
}, 'Use a time from 1900 to 2999');

/** When it was done: one field, of which a write has all or none (`completionDates`). */
const dates = {
  /** The device's instant, which the server caps at its own clock (ADR 0003). */
  completedAt: instantSchema,
  /** False when only a day was picked; `completedAt` is then a placeholder to order by. */
  timeKnown: z.boolean(),
  /** The server works it out from `completedAt` when the time is known. */
  completedOn: calendarDateSchema,
  /** The home's zone, which `completedOn` is read in. */
  zone: timeZoneSchema,
};

const note = shortTextSchema(500).nullable();

/** A completion as devices hold it. */
export const completionSchema = z.object({
  /** UUIDv7 made on the device. */
  id: idSchema,
  trackerId: idSchema,
  ...dates,
  completedAt: timestampSchema,
  /** Any name the server took: a device that does not know it must still read the row. */
  zone: z.string().min(1),
  /** What it was for. The server's; until the row syncs, the device's own from the same engine. */
  dueOn: z.iso.date().nullable(),
  outsideWindow: z.boolean(),
  /** The Last Done entry made with the tracker. */
  initial: z.boolean(),
  /** A use of a usage tracker, or the tracker done. Fixed. A row from before uses is `complete`. */
  kind: completionKindSchema.default('complete'),
  note,
  /** The user. Null once that account is gone. */
  completedBy: z.string().nullable(),
  createdAt: timestampSchema,
  /**
   * The removed completion this one brings back (ADR 0004). Only on the device that undid the
   * removal, until the synced row arrives.
   */
  restores: idSchema.optional(),
});
export type Completion = z.infer<typeof completionSchema>;

/**
 * A completion is made under its tracker, whose id is in the path. Without a kind it is `complete`,
 * as from a client before uses or a phone's notification. A use is never the Last Done entry.
 */
export const createCompletionSchema = z
  .object({
    id: idSchema,
    ...dates,
    initial: z.boolean(),
    kind: completionKindSchema.default('complete'),
    note,
    restores: idSchema.optional(),
  })
  .refine(({ kind, initial }) => !(kind === 'use' && initial), 'A use is never the first entry');
export type CreateCompletion = z.infer<typeof createCompletionSchema>;

/** The fields that travel as one. */
export const COMPLETION_DATE_FIELDS = Object.keys(dates) as (keyof typeof dates)[];

/** Only the fields that changed: the four dates, the note, or both. */
export const updateCompletionSchema = z
  .object({ ...dates, note })
  .partial()
  .strict()
  .refine((changes) => Object.keys(changes).length > 0, 'Nothing to change')
  .refine((changes) => {
    const sent = COMPLETION_DATE_FIELDS.filter((field) => changes[field] !== undefined);
    return sent.length === 0 || sent.length === COMPLETION_DATE_FIELDS.length;
  }, 'Send all of the dates or none');
export type UpdateCompletion = z.infer<typeof updateCompletionSchema>;

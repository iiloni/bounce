import { z } from 'zod';
import { idSchema, timestampSchema } from './sync';
import { shortTextSchema } from './text';

/** A tag as devices hold it: flat, and its name need not be unique. */
export const tagSchema = z.object({
  /** UUIDv7 made on the device. */
  id: idSchema,
  name: shortTextSchema(100),
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type Tag = z.infer<typeof tagSchema>;

export const createTagSchema = tagSchema.omit({ createdAt: true, updatedAt: true });
export type CreateTag = z.infer<typeof createTagSchema>;

/** Only the fields that changed, which apply in the order they reach the server (ADR 0004). */
export const updateTagSchema = createTagSchema
  .omit({ id: true })
  .partial()
  .strict()
  .refine((changes) => Object.keys(changes).length > 0, 'Nothing to change');
export type UpdateTag = z.infer<typeof updateTagSchema>;

/** That a tracker has a tag. The two ids are its key, and it is added and removed whole. */
export const trackerTagSchema = z.object({ trackerId: idSchema, tagId: idSchema });
export type TrackerTag = z.infer<typeof trackerTagSchema>;

/** A tracker's tag is added under the tracker, whose id is in the path. */
export const addTrackerTagSchema = trackerTagSchema.pick({ tagId: true });
export type AddTrackerTag = z.infer<typeof addTrackerTagSchema>;

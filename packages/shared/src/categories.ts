import { z } from 'zod';
import { colorSchema } from './colors';
import { comparePositions, positionSchema } from './position';
import { timestampSchema } from './sync';
import { shortTextSchema } from './text';

/** A category as devices hold it. The home it belongs to is the server's to say (ADR 0002). */
export const categorySchema = z.object({
  /** UUIDv7 made on the device. */
  id: z.uuid(),
  name: shortTextSchema(100),
  /** The name of a bundled icon. */
  icon: z
    .string()
    .max(50)
    .regex(/^[a-z][a-z0-9-]*$/)
    .nullable(),
  color: colorSchema.nullable(),
  /** Fractional index; ties break by id. */
  position: positionSchema,
  createdAt: timestampSchema,
  updatedAt: timestampSchema,
});
export type Category = z.infer<typeof categorySchema>;

export const createCategorySchema = categorySchema.omit({ createdAt: true, updatedAt: true });
export type CreateCategory = z.infer<typeof createCategorySchema>;

/** Only the fields that changed, which apply in the order they reach the server (ADR 0004). */
export const updateCategorySchema = createCategorySchema
  .omit({ id: true })
  .partial()
  .strict()
  .refine((changes) => Object.keys(changes).length > 0, 'Nothing to change');
export type UpdateCategory = z.infer<typeof updateCategorySchema>;

export function compareCategories(
  a: Pick<Category, 'position' | 'id'>,
  b: Pick<Category, 'position' | 'id'>,
) {
  return comparePositions(a.position, b.position) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

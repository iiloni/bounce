import {
  type CreateCategory,
  createCategorySchema,
  type UpdateCategory,
  type UpdateHome,
  updateCategorySchema,
  updateHomeSchema,
} from '@bounce/shared';
import type { z } from 'zod';

// What each queued mutation sends. The outbox keeps a mutation's row before (`original`) and
// after (`modified`) and the fields it changed (`changes`) across reloads and app updates, so
// everything a request needs is worked out from those three, and from rows of an older shape.

/** The changed fields the server takes, or null when there are none. */
function changedFields<T extends z.ZodObject>(schema: T, changes: object): z.infer<T> | null {
  const sent = Object.entries(changes).filter(
    ([field, value]) => field in schema.shape && value !== undefined,
  );
  return sent.length === 0 ? null : schema.parse(Object.fromEntries(sent));
}

export const homeUpdateRequest = (changes: object): UpdateHome | null =>
  changedFields(updateHomeSchema, changes);

/** Without the times the device stamped for the time being. */
export const categoryCreateRequest = (category: object): CreateCategory =>
  createCategorySchema.parse(category);

export const categoryUpdateRequest = (changes: object): UpdateCategory | null =>
  changedFields(updateCategorySchema, changes);

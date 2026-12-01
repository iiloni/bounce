import { z } from 'zod';

/**
 * A short text a person typed, trimmed. Postgres cannot store a NUL in text, and a write it
 * refuses would fail the same way on every retry, so they are dropped here.
 */
export const shortTextSchema = (max: number) =>
  z
    .string()
    .overwrite((value) => value.replaceAll('\u0000', ''))
    .trim()
    .min(1)
    .max(max);

import { z } from 'zod';

/** Change only for incompatible API/sync contracts. */
export const API_PROTOCOL_VERSION = 2;
export const API_PROTOCOL_HEADER = 'X-Bounce-Protocol';

export const protocolRangeSchema = z
  .object({ min: z.number().int().positive(), max: z.number().int().positive() })
  .refine(({ min, max }) => min <= max, 'Invalid protocol range');
export type ProtocolRange = z.infer<typeof protocolRangeSchema>;

export const SUPPORTED_API_PROTOCOLS: ProtocolRange = {
  min: API_PROTOCOL_VERSION,
  max: API_PROTOCOL_VERSION,
};

export type CompatibilityIssue = 'client-too-old' | 'server-too-old';
export function protocolCompatibility(
  version: number,
  range: ProtocolRange,
): CompatibilityIssue | null {
  if (version < range.min) return 'client-too-old';
  if (version > range.max) return 'server-too-old';
  return null;
}

export const protocolErrorSchema = z.object({
  code: z.literal('INCOMPATIBLE_PROTOCOL'),
  error: z.string(),
  protocol: protocolRangeSchema,
});
export type ProtocolError = z.infer<typeof protocolErrorSchema>;

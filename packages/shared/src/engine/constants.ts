import type { Escalation, Priority } from './schedule';

/**
 * The engine's tunable numbers (ADR 0006). Changing one changes every screen at once and
 * rewrites nothing, since no score is stored.
 */

/** Without an override, the lead is this much of the interval, up to the maximum. */
export const DEFAULT_LEAD_FRACTION = 0.25;
export const DEFAULT_LEAD_MAX_DAYS = 7;

/** How much of `lead` is used up before the lead window opens. The window uses the rest. */
export const FRESH_LEAD_DROP = 0.2;

/** Larger is slower. */
export const ESCALATION_K: Record<Escalation, number> = { gentle: 5, standard: 2, steep: 0.75 };

/** Freshness on the due date, where the lead side hands over to the severity side. */
export const FRESHNESS_AT_DUE = 0.5;

export const PRIORITY_WEIGHT: Record<Priority, number> = { low: 0.5, normal: 1, high: 2 };

/** How much more a tracker weighs in Home Freshness % as it loses freshness. */
export const LOST_FRESHNESS_WEIGHT = 3;

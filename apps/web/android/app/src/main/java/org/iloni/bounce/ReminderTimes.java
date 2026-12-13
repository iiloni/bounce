package org.iloni.bounce;

/**
 * Which of a reminder's rings come next or have come due. The web app and the server work the
 * rings out with the engine (packages/shared/src/engine/reminders.ts) and hand the phone instants,
 * so here there is only counting: no zone, no calendar.
 */
final class ReminderTimes {
    /** A ring missed by more than this (the phone was off) is not rung late, as on the server. */
    static final long LATE_MS = 24L * 60 * 60 * 1000;

    private ReminderTimes() {}

    /** The first ring later than `after`, or -1 for none. Rings come soonest first; nothing relies on it. */
    static long next(long[] rings, long after) {
        long next = -1;
        for (long ring : rings) {
            if (ring > after && (next < 0 || ring < next)) next = ring;
        }
        return next;
    }

    /**
     * The latest ring in (after, now], or -1 for none. Only that one rings: those before it came
     * due while the phone could not ring them, and are skipped rather than rung one after another.
     */
    static long due(long[] rings, long after, long now) {
        long due = -1;
        for (long ring : rings) {
            if (ring > after && ring <= now && ring > due) due = ring;
        }
        return due;
    }
}

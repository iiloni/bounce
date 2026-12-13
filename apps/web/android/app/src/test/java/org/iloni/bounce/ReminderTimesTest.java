package org.iloni.bounce;

import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class ReminderTimesTest {
    private static final long[] RINGS = {100, 200, 300};

    @Test
    public void nextIsTheFirstRingAfterAnInstant() {
        assertEquals(100, ReminderTimes.next(RINGS, 0));
        assertEquals(300, ReminderTimes.next(RINGS, 200));
        assertEquals(-1, ReminderTimes.next(RINGS, 300));
        assertEquals(200, ReminderTimes.next(new long[] {300, 200}, 100));
        assertEquals(-1, ReminderTimes.next(new long[0], 0));
    }

    @Test
    public void dueIsOnlyTheLatestRingSinceTheLastOne() {
        assertEquals(300, ReminderTimes.due(RINGS, 0, 350));
        assertEquals(200, ReminderTimes.due(RINGS, 100, 250));
        assertEquals(-1, ReminderTimes.due(RINGS, 300, 400));
        assertEquals(-1, ReminderTimes.due(RINGS, 0, 99));
        assertEquals(100, ReminderTimes.due(RINGS, 99, 100));
    }
}

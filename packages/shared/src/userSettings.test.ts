import { describe, expect, it } from 'vitest';
import {
  DEFAULT_USER_SETTINGS,
  updateUserSettingsSchema,
  userSettingsSchema,
} from './userSettings';

describe('user settings', () => {
  it('take any one field, or several', () => {
    expect(updateUserSettingsSchema.parse({ showHomeFreshness: false })).toEqual({
      showHomeFreshness: false,
    });
    const times = { morning: '07:30', afternoon: '12:00', evening: '19:45' };
    expect(
      updateUserSettingsSchema.parse({ sound: false, snoozeMinutes: 60, reminderTimes: times }),
    ).toEqual({ sound: false, snoozeMinutes: 60, reminderTimes: times });
    expect(updateUserSettingsSchema.parse({ reminderTimes: null })).toEqual({
      reminderTimes: null,
    });
  });

  it.each([
    {},
    { snoozeMinutes: 45 },
    { snoozeMinutes: '30' },
    { showHomeFreshness: 'yes' },
    { sound: null },
    { reminderTimes: { morning: '8:00', afternoon: '13:00', evening: '18:00' } },
    { reminderTimes: { morning: '08:00', afternoon: '13:00' } },
    { reminderTimes: { morning: '08:00', afternoon: '13:00', evening: '18:00', night: '23:00' } },
    { userId: 'someone-else' },
    { homeId: '0190b4f4-7a3e-7cc0-8a59-1b2c3d4e5f60' },
    { theme: 'dark' },
  ])('refuse %j', (changes) => {
    expect(updateUserSettingsSchema.safeParse(changes).success).toBe(false);
  });

  it('read a synced row', () => {
    const row = {
      userId: 'ada',
      ...DEFAULT_USER_SETTINGS,
      createdAt: '2026-12-01T09:00:00.000Z',
      updatedAt: '2026-12-01T09:00:00.000Z',
    };
    expect(userSettingsSchema.parse(row)).toEqual(row);
  });
});

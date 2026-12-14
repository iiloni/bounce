import { describe, expect, it } from 'vitest';
import {
  completionCreateRequest,
  completionUpdateRequest,
  homeUpdateRequest,
  reminderCreateRequest,
  reminderUpdateRequest,
  tagCreateRequest,
  tagUpdateRequest,
  trackerCreateRequest,
  trackerTagAddRequest,
  trackerUpdateRequest,
  userSettingsCreateRequest,
  userSettingsUpdateRequest,
} from './writeRequests';

const tag = {
  id: '019bd4c0-0000-7000-8000-000000000001',
  name: 'Kitchen',
  parentId: null,
  icon: null,
  color: null,
  position: 'a0',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const id = '019bd4c0-0000-7000-8000-000000000003';
const times = { createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' };
const tracker = {
  id,
  name: 'Bed sheets',
  notes: null,
  primaryTagId: null,
  scheduleType: 'relative',
  schedule: { every: 14, unit: 'day' },
  leadDays: null,
  escalation: 'standard',
  priority: 'normal',
  durationMinutes: null,
  energy: null,
  deletedAt: null,
  ...times,
};
const completion = {
  id,
  trackerId: tag.id,
  completedAt: '2026-11-30T09:00:00.000Z',
  timeKnown: true,
  completedOn: '2026-11-30',
  zone: 'Asia/Kathmandu',
  dueOn: '2026-11-29',
  outsideWindow: true,
  initial: false,
  note: null,
  completedBy: 'user-1',
  createdAt: times.createdAt,
};
/** An update of a row, as the outbox keeps it. */
const update = (row: object, changes: object) => ({ changes, modified: { ...row, ...changes } });

it('creates a tag without the times the device stamped', () => {
  const { createdAt, updatedAt, ...request } = tag;
  expect(tagCreateRequest(tag)).toEqual(request);
});

it('updates only the fields that changed, so another device’s edit to the rest stands', () => {
  expect(tagUpdateRequest({ name: 'Bathroom' })).toEqual({ name: 'Bathroom' });
  expect(tagUpdateRequest({ color: null, icon: undefined })).toEqual({ color: null });
  expect(homeUpdateRequest({ timeZone: 'Asia/Tokyo' })).toEqual({ timeZone: 'Asia/Tokyo' });
});

it('leaves out what the server does not take, and sends nothing when that is all', () => {
  expect(tagUpdateRequest({ name: 'Bathroom', updatedAt: 'x', oldField: 1 })).toEqual({
    name: 'Bathroom',
  });
  expect(tagUpdateRequest({ updatedAt: 'x' })).toBeNull();
  expect(homeUpdateRequest({ updatedAt: 'x' })).toBeNull();
});

it('never names a home', () => {
  const homeId = '019bd4c0-0000-7000-8000-000000000002';
  expect(tagCreateRequest({ ...tag, homeId })).not.toHaveProperty('homeId');
  expect(tagUpdateRequest({ name: 'Bathroom', homeId })).toEqual({ name: 'Bathroom' });
});

it('creates trackers, tags and completions without what the server sets', () => {
  const homeId = tag.id;
  const { deletedAt, createdAt, updatedAt, ...trackerRequest } = tracker;
  expect(trackerCreateRequest({ ...tracker, homeId })).toEqual(trackerRequest);
  expect(tagCreateRequest({ id, name: 'Quick', homeId, ...times })).toEqual({
    id,
    name: 'Quick',
    parentId: null,
    icon: null,
    color: null,
    position: null,
  });
  expect(trackerTagAddRequest({ trackerId: tag.id, tagId: id, homeId })).toEqual({
    tagId: id,
  });
  const { trackerId, dueOn, outsideWindow, completedBy, createdAt: _, ...rest } = completion;
  // Queued before uses, without a kind: the tracker done.
  const request = { ...rest, kind: 'complete' };
  expect(completionCreateRequest({ ...completion, homeId })).toEqual(request);
  expect(completionCreateRequest({ ...completion, kind: 'use' })).toEqual({
    ...request,
    kind: 'use',
  });
  const restores = tag.id;
  expect(completionCreateRequest({ ...completion, restores })).toEqual({ ...request, restores });
});

it('updates a tag and a tracker by the fields that changed', () => {
  expect(tagUpdateRequest({ name: 'Garden', updatedAt: 'x' })).toEqual({ name: 'Garden' });
  expect(tagUpdateRequest({ updatedAt: 'x' })).toBeNull();
  expect(trackerUpdateRequest(update(tracker, { name: 'Sheets', primaryTagId: null }))).toEqual({
    name: 'Sheets',
    primaryTagId: null,
  });
  expect(trackerUpdateRequest(update(tracker, { updatedAt: 'x', homeId: id }))).toBeNull();
});

it('sends a schedule with its type, whichever of them changed', () => {
  const schedule = { every: 3, unit: 'week' };
  expect(trackerUpdateRequest(update(tracker, { schedule }))).toEqual({
    scheduleType: 'relative',
    schedule,
  });
  const { scheduleType, schedule: kept } = tracker;
  expect(trackerUpdateRequest(update(tracker, { scheduleType }))).toEqual({
    scheduleType,
    schedule: kept,
  });
});

it('sends whether a tracker is deleted, and not when', () => {
  const deletedAt = '2026-11-30T09:00:00.000Z';
  expect(trackerUpdateRequest(update(tracker, { deletedAt }))).toEqual({ deleted: true });
  expect(trackerUpdateRequest(update(tracker, { deletedAt: null }))).toEqual({ deleted: false });
});

it('sends a completion’s dates as one, whichever of them changed, and its note alone', () => {
  const { completedAt, timeKnown, completedOn, zone } = completion;
  const dates = { completedAt, timeKnown, completedOn, zone };
  for (const changes of [
    { completedAt: '2026-11-29T09:00:00.000Z' },
    { timeKnown: false },
    { completedOn: '2026-11-29', dueOn: '2026-11-01', outsideWindow: false },
    { zone: 'UTC' },
  ]) {
    const { dueOn, outsideWindow, ...sent } = { dueOn: null, outsideWindow: null, ...changes };
    expect(completionUpdateRequest(update(completion, changes))).toEqual({ ...dates, ...sent });
  }
  expect(completionUpdateRequest(update(completion, { note: 'Quick' }))).toEqual({ note: 'Quick' });
});

it('sends nothing for a target another completion’s change gave it', () => {
  const changes = { dueOn: '2026-11-01', outsideWindow: false };
  expect(completionUpdateRequest(update(completion, changes))).toBeNull();
});

const server = { userId: 'user-1', snoozedUntil: null, snoozedFor: null, firedAt: null, ...times };
const due = {
  id,
  trackerId: tag.id,
  kind: 'due',
  daysBefore: 2,
  time: '09:00',
  repeatDaily: false,
  ...server,
};
const once = {
  id,
  trackerId: tag.id,
  kind: 'once',
  localAt: '2026-12-05T17:00',
  timeZone: 'Europe/Berlin',
  setOn: '2026-12-02',
  setAt: '2026-12-02T08:00:00.000Z',
  ...server,
};

it('creates a reminder without what the server sets', () => {
  const made = { id, trackerId: tag.id };
  expect(reminderCreateRequest(due)).toEqual({
    ...made,
    kind: 'due',
    daysBefore: 2,
    time: '09:00',
    repeatDaily: false,
  });
  expect(reminderCreateRequest(once)).toEqual({
    ...made,
    kind: 'once',
    localAt: '2026-12-05T17:00',
    timeZone: 'Europe/Berlin',
    setOn: '2026-12-02',
  });
});

it('updates a due reminder by the fields that changed', () => {
  expect(reminderUpdateRequest(update(due, { time: '18:00' }))).toEqual({ time: '18:00' });
  expect(reminderUpdateRequest(update(due, { daysBefore: 0, repeatDaily: true }))).toEqual({
    daysBefore: 0,
    repeatDaily: true,
  });
  expect(reminderUpdateRequest(update(due, { firedAt: times.createdAt }))).toBeNull();
});

it('sends a one-off’s time as one with its zone and the day it was set, and not when', () => {
  const { localAt, timeZone, setOn } = once;
  for (const changes of [
    { localAt: '2026-12-06T08:00', setAt: '2026-12-03T08:00:00.000Z' },
    { timeZone: 'UTC' },
    { setOn: '2026-12-03' },
  ]) {
    const { setAt: _, ...sent } = { setAt: null, ...changes };
    expect(reminderUpdateRequest(update(once, changes))).toEqual({
      localAt,
      timeZone,
      setOn,
      ...sent,
    });
  }
});

it('sends a snooze as one, with the due date it is for', () => {
  const snoozedUntil = '2026-12-05T08:30:00.000Z';
  expect(reminderUpdateRequest(update(due, { snoozedUntil, snoozedFor: '2026-12-07' }))).toEqual({
    snoozedUntil,
    snoozedFor: '2026-12-07',
  });
  expect(reminderUpdateRequest(update(once, { snoozedUntil }))).toEqual({
    snoozedUntil,
    snoozedFor: null,
  });
});

describe('user settings', () => {
  const settings = {
    userId: 'user-1',
    showHomeFreshness: true,
    sound: true,
    snoozeMinutes: 30,
    reminderTimes: null,
    ...times,
  };

  it('are made with only the fields set otherwise than the defaults', () => {
    expect(userSettingsCreateRequest({ ...settings, sound: false })).toEqual({ sound: false });
    const reminderTimes = { morning: '07:00', afternoon: '13:00', evening: '18:00' };
    expect(userSettingsCreateRequest({ ...settings, snoozeMinutes: 15, reminderTimes })).toEqual({
      snoozeMinutes: 15,
      reminderTimes,
    });
    // Another device's choices for the rest stand.
    expect(userSettingsCreateRequest(settings)).toBeNull();
  });

  it('update only the fields that changed, and never whose they are', () => {
    expect(userSettingsUpdateRequest({ showHomeFreshness: false })).toEqual({
      showHomeFreshness: false,
    });
    expect(userSettingsUpdateRequest({ userId: 'user-2', updatedAt: times.updatedAt })).toBeNull();
  });
});

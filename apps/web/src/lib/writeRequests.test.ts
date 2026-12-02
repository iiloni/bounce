import { expect, it } from 'vitest';
import {
  categoryCreateRequest,
  categoryUpdateRequest,
  completionCreateRequest,
  completionUpdateRequest,
  homeUpdateRequest,
  tagCreateRequest,
  tagUpdateRequest,
  trackerCreateRequest,
  trackerTagAddRequest,
  trackerUpdateRequest,
} from './writeRequests';

const category = {
  id: '019bd4c0-0000-7000-8000-000000000001',
  name: 'Kitchen',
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
  categoryId: null,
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
  trackerId: category.id,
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

it('creates a category without the times the device stamped', () => {
  const { createdAt, updatedAt, ...request } = category;
  expect(categoryCreateRequest(category)).toEqual(request);
});

it('updates only the fields that changed, so another device’s edit to the rest stands', () => {
  expect(categoryUpdateRequest({ name: 'Bathroom' })).toEqual({ name: 'Bathroom' });
  expect(categoryUpdateRequest({ color: null, icon: undefined })).toEqual({ color: null });
  expect(homeUpdateRequest({ timeZone: 'Asia/Tokyo' })).toEqual({ timeZone: 'Asia/Tokyo' });
});

it('leaves out what the server does not take, and sends nothing when that is all', () => {
  expect(categoryUpdateRequest({ name: 'Bathroom', updatedAt: 'x', oldField: 1 })).toEqual({
    name: 'Bathroom',
  });
  expect(categoryUpdateRequest({ updatedAt: 'x' })).toBeNull();
  expect(homeUpdateRequest({ updatedAt: 'x' })).toBeNull();
});

it('never names a home', () => {
  const homeId = '019bd4c0-0000-7000-8000-000000000002';
  expect(categoryCreateRequest({ ...category, homeId })).not.toHaveProperty('homeId');
  expect(categoryUpdateRequest({ name: 'Bathroom', homeId })).toEqual({ name: 'Bathroom' });
});

it('creates trackers, tags and completions without what the server sets', () => {
  const homeId = category.id;
  const { deletedAt, createdAt, updatedAt, ...trackerRequest } = tracker;
  expect(trackerCreateRequest({ ...tracker, homeId })).toEqual(trackerRequest);
  expect(tagCreateRequest({ id, name: 'Quick', homeId, ...times })).toEqual({ id, name: 'Quick' });
  expect(trackerTagAddRequest({ trackerId: category.id, tagId: id, homeId })).toEqual({
    tagId: id,
  });
  const { trackerId, dueOn, outsideWindow, completedBy, createdAt: _, ...request } = completion;
  expect(completionCreateRequest({ ...completion, homeId })).toEqual(request);
  const restores = category.id;
  expect(completionCreateRequest({ ...completion, restores })).toEqual({ ...request, restores });
});

it('updates a tag and a tracker by the fields that changed', () => {
  expect(tagUpdateRequest({ name: 'Garden', updatedAt: 'x' })).toEqual({ name: 'Garden' });
  expect(tagUpdateRequest({ updatedAt: 'x' })).toBeNull();
  expect(trackerUpdateRequest(update(tracker, { name: 'Sheets', categoryId: null }))).toEqual({
    name: 'Sheets',
    categoryId: null,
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

import { type FixedCalendarSchedule, occurrenceAfter, type Tracker } from '@bounce/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type TrackerSection, TrackerSectionForm } from './TrackerSectionForm';

vi.mock('motion/react', async (original) => ({
  ...(await original<typeof import('motion/react')>()),
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
}));

const mocks = vi.hoisted(() => ({ editTracker: vi.fn(() => true) }));
vi.mock('@/lib/trackers', () => ({ editTracker: mocks.editTracker }));
vi.mock('@/lib/tags', () => ({ useTags: () => ({ tags: [], isLoading: false }) }));

const TODAY = '2026-12-02';

const rent = {
  id: 'tracker-1',
  name: 'Rent',
  notes: null,
  primaryTagId: null,
  scheduleType: 'fixed_calendar',
  schedule: {
    frequency: 'monthly',
    interval: 1,
    anchor: '2025-01-01',
    startsOn: '2025-01-02',
    earlyDays: null,
    lateDays: 5,
    monthDays: [1],
  },
  leadDays: null,
  escalation: 'steep',
  priority: 'high',
  durationMinutes: null,
  energy: null,
  deletedAt: null,
  createdAt: '',
  updatedAt: '',
} as Tracker;

const onClose = vi.fn();

function show(section: TrackerSection, tracker = rent) {
  return render(
    <TrackerSectionForm tracker={tracker} section={section} today={TODAY} onClose={onClose} />,
  );
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const choose = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
const press = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

describe('TrackerSectionForm', () => {
  it('starts from the tracker and saves only what changed', () => {
    show('effort');
    expect(screen.getByRole('form', { name: 'Edit duration and energy' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'No duration' })).toBeChecked();
    choose('15 min');
    choose('Low');
    press('Save');
    expect(mocks.editTracker).toHaveBeenCalledWith('tracker-1', {
      changes: { durationMinutes: 15, energy: 'low' },
      schedule: undefined,
      tags: { added: [], removed: [] },
    });
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('takes a one-minute duration in one tap', () => {
    show('effort');
    choose('1 min');
    expect(screen.queryByLabelText('Duration in minutes')).not.toBeInTheDocument();
    press('Save');
    expect(mocks.editTracker).toHaveBeenCalledWith('tracker-1', {
      changes: { durationMinutes: 1 },
      schedule: undefined,
      tags: { added: [], removed: [] },
    });
  });

  it('shows a saved one-minute duration as its preset, not Other', () => {
    show('effort', { ...rent, durationMinutes: 1 });
    expect(screen.getByRole('radio', { name: '1 min' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'Other' })).not.toBeChecked();
  });

  it('saves a changed window with the rest of the rule as it was', () => {
    show('timing');
    const priority = screen.getByRole('group', { name: 'Priority' });
    expect(within(priority).getByRole('radio', { name: 'High' })).toBeChecked();
    expect(screen.getByLabelText('Late window in days')).toHaveValue(5);
    type('Late window in days', '7');
    press('Save');
    expect(mocks.editTracker).toHaveBeenCalledWith('tracker-1', {
      changes: {},
      schedule: { scheduleType: 'fixed_calendar', schedule: { ...rent.schedule, lateDays: 7 } },
      tags: { added: [], removed: [] },
    });
  });

  it('keeps a wrong value from saving', () => {
    show('timing');
    type('Late window in days', '1000');
    press('Save');
    expect(mocks.editTracker).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Late window in days')).toBeInvalid();
  });

  it('leaves on Cancel or Escape without saving, and keeps Escape from the tracker', () => {
    show('effort');
    choose('Low');
    press('Cancel');
    expect(onClose).toHaveBeenCalledOnce();

    const outside = vi.fn();
    document.addEventListener('keydown', outside);
    fireEvent.keyDown(screen.getByRole('radio', { name: 'Low' }), { key: 'Escape' });
    document.removeEventListener('keydown', outside);
    expect(onClose).toHaveBeenCalledTimes(2);
    expect(outside).not.toHaveBeenCalled();
    expect(mocks.editTracker).not.toHaveBeenCalled();
  });

  it('shows the next date of the rule as it is anchored', () => {
    const fortnightly = {
      ...rent,
      schedule: {
        frequency: 'weekly',
        interval: 2,
        anchor: '2026-11-23',
        startsOn: '2026-11-23',
        earlyDays: null,
        lateDays: null,
        weekdays: [1],
      },
    } as Tracker;
    const kept = occurrenceAfter(fortnightly.schedule as FixedCalendarSchedule, '2026-12-01');
    const fromToday = occurrenceAfter(
      { ...(fortnightly.schedule as FixedCalendarSchedule), anchor: TODAY, startsOn: TODAY },
      '2026-12-01',
    );
    expect(kept).not.toBe(fromToday);
    show('schedule', fortnightly);
    expect(screen.getByText(/^Next on/).querySelector('time')).toHaveAttribute('dateTime', kept);
    // Saved untouched, the rule is not sent at all.
    press('Save');
    expect(mocks.editTracker).toHaveBeenCalledWith(
      'tracker-1',
      expect.objectContaining({ schedule: undefined }),
    );
  });

  it('opens an interval of its own on Other, and saves a common one with a tap', () => {
    const filter = {
      ...rent,
      scheduleType: 'relative',
      schedule: { every: 10, unit: 'day' },
    } as Tracker;
    show('schedule', filter);
    expect(screen.getByRole('radio', { name: 'Other interval' })).toBeChecked();
    expect(screen.getByLabelText('Every')).toHaveValue(10);
    expect(screen.getByRole('radio', { name: 'Days' })).toBeChecked();
    choose('Every month');
    expect(screen.queryByLabelText('Every')).toBeNull();
    press('Save');
    expect(mocks.editTracker).toHaveBeenCalledWith(
      'tracker-1',
      expect.objectContaining({
        schedule: { scheduleType: 'relative', schedule: { every: 1, unit: 'month' } },
      }),
    );
  });

  it('switches to no schedule and back, keeping its timing on the row', () => {
    show('schedule');
    choose('No schedule');
    press('Save');
    expect(mocks.editTracker).toHaveBeenLastCalledWith('tracker-1', {
      changes: {},
      schedule: { scheduleType: 'none', schedule: {} },
      tags: { added: [], removed: [] },
    });
    onClose.mockClear();
    const sponge = { ...rent, scheduleType: 'none', schedule: {} } as Tracker;
    show('schedule', sponge);
    const schedules = screen.getAllByRole('radio', { name: 'No schedule' });
    expect(schedules.at(-1)).toBeChecked();
    fireEvent.click(screen.getAllByRole('radio', { name: 'Bounce timer' }).at(-1)!);
    fireEvent.click(screen.getAllByRole('radio', { name: 'Every 2 weeks' }).at(-1)!);
    fireEvent.click(screen.getAllByRole('button', { name: 'Save' }).at(-1)!);
    expect(mocks.editTracker).toHaveBeenLastCalledWith('tracker-1', {
      changes: {},
      schedule: { scheduleType: 'relative', schedule: { every: 2, unit: 'week' } },
      tags: { added: [], removed: [] },
    });
  });
});

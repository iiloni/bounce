import type { Completion, Tracker } from '@bounce/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isUpdateReloadBlocked } from '@/lib/useUpdateReloadBlocked';
import { TrackerList } from './TrackerList';

const mocks = vi.hoisted(() => ({
  complete: vi.fn(),
  removeCompletion: vi.fn(),
  restoreCompletion: vi.fn(),
  createTracker: vi.fn(),
  deleteTracker: vi.fn(),
  restoreTracker: vi.fn(),
  trackers: [] as Tracker[],
  completions: [] as Completion[],
  isLoading: false,
}));
vi.mock('@/lib/completions', () => mocks);
vi.mock('@/lib/trackers', () => mocks);
vi.mock('@/lib/collections', () => ({
  useTrackers: () => ({ trackers: mocks.trackers, isLoading: mocks.isLoading }),
  useCompletions: () => ({
    byTracker: new Map([['sheets', mocks.completions]]),
    isLoading: mocks.isLoading,
  }),
}));

const sheets: Tracker = {
  id: 'sheets',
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
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};
const done = (id: string, day: string, changes: Partial<Completion> = {}): Completion => ({
  id,
  trackerId: 'sheets',
  completedAt: `${day}T09:00:00.000Z`,
  timeKnown: true,
  completedOn: day,
  zone: 'UTC',
  dueOn: null,
  outsideWindow: false,
  initial: false,
  note: null,
  completedBy: 'user-1',
  createdAt: `${day}T09:00:00.000Z`,
  ...changes,
});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-11-30T09:00:00.000Z') });
  mocks.trackers = [sheets];
  mocks.completions = [
    done('one', '2026-11-01', { initial: true }),
    done('two', '2026-11-13', { dueOn: '2026-11-15' }),
    done('three', '2026-11-13', { dueOn: '2026-11-15', completedAt: '2026-11-13T10:00:00.000Z' }),
  ];
  mocks.isLoading = false;
});
afterEach(() => vi.useRealTimers());

const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

it('shows what is due and what was done', () => {
  render(<TrackerList zone="UTC" />);
  const row = screen.getByRole('article', { name: 'Bed sheets' });
  expect(row).toHaveTextContent('overdue · due 2026-11-27');
  expect(within(row).getByText('History (3)')).toBeInTheDocument();
  expect(
    within(row)
      .getAllByRole('listitem', { hidden: true })
      .map(({ textContent }) => textContent),
  ).toEqual([
    '2026-11-13, for 2026-11-15, again that day',
    '2026-11-13, for 2026-11-15',
    '2026-11-01, Last Done',
  ]);
});

it('completes a tracker, and undoes it', () => {
  mocks.complete.mockReturnValue('new');
  render(<TrackerList zone="UTC" />);
  tap('Complete Bed sheets');
  expect(mocks.complete).toHaveBeenCalledExactlyOnceWith('sheets');
  tap('Undo');
  expect(mocks.removeCompletion).toHaveBeenCalledExactlyOnceWith('new');
  expect(screen.queryByRole('button', { name: 'Undo' })).not.toBeInTheDocument();
});

it('removes a completion, and undoes that', () => {
  const removal = { completion: mocks.completions[0] };
  mocks.removeCompletion.mockReturnValue(removal);
  render(<TrackerList zone="UTC" />);
  fireEvent.click(screen.getByLabelText('Remove the completion of 2026-11-01'));
  expect(mocks.removeCompletion).toHaveBeenCalledExactlyOnceWith('one');
  tap('Undo removal');
  expect(mocks.restoreCompletion).toHaveBeenCalledExactlyOnceWith(removal);
  expect(screen.queryByRole('button', { name: 'Undo removal' })).not.toBeInTheDocument();
});

it('offers no undo of what did not happen', () => {
  mocks.complete.mockReturnValue(null);
  mocks.removeCompletion.mockReturnValue(null);
  render(<TrackerList zone="UTC" />);
  tap('Complete Bed sheets');
  fireEvent.click(screen.getByLabelText('Remove the completion of 2026-11-01'));
  expect(screen.queryByRole('button', { name: /^Undo/ })).not.toBeInTheDocument();
});

it('deletes a tracker, and restores a deleted one', () => {
  mocks.trackers = [sheets, { ...sheets, id: 'bins', name: 'Bins', deletedAt: sheets.createdAt }];
  render(<TrackerList zone="UTC" />);
  expect(screen.queryByRole('button', { name: 'Complete Bins' })).not.toBeInTheDocument();
  tap('Delete Bed sheets');
  expect(mocks.deleteTracker).toHaveBeenCalledExactlyOnceWith('sheets');
  tap('Restore Bins');
  expect(mocks.restoreTracker).toHaveBeenCalledExactlyOnceWith('bins');
});

it('creates a tracker of either schedule, but not without a name', () => {
  render(<TrackerList zone="UTC" />);
  tap('Create tracker');
  expect(mocks.createTracker).not.toHaveBeenCalled();
  const type = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  type('New tracker', 'Filter');
  expect(isUpdateReloadBlocked()).toBe(true);
  type('Days', '30');
  type('Last done (optional)', '2026-11-20');
  // The browser refuses a date the schema would.
  expect(screen.getByLabelText('Last done (optional)')).toHaveAttribute('min', '1900-01-01');
  tap('Create tracker');
  expect(isUpdateReloadBlocked()).toBe(false);
  expect(mocks.createTracker).toHaveBeenLastCalledWith(
    { name: 'Filter', scheduleType: 'relative', schedule: { every: 30, unit: 'day' } },
    '2026-11-20',
  );
  type('New tracker', 'Bins');
  type('Due', '2');
  tap('Create tracker');
  expect(mocks.createTracker).toHaveBeenLastCalledWith(
    expect.objectContaining({
      name: 'Bins',
      scheduleType: 'fixed_calendar',
      schedule: expect.objectContaining({ frequency: 'weekly', weekdays: [2] }),
    }),
    null,
  );
  expect(screen.getByLabelText('New tracker')).toHaveValue('');
});

it('says it is loading only before there is anything to show', () => {
  mocks.isLoading = true;
  const { rerender } = render(<TrackerList zone="UTC" />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  mocks.trackers = [];
  rerender(<TrackerList zone="UTC" />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading trackers…');
});

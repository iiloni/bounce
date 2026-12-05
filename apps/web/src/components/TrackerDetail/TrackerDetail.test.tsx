import type { Completion, Tracker } from '@bounce/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { closeDetail, detailPane } from '@/lib/splitView';
import { openTrackerDetail, TrackerDetail } from './TrackerDetail';

const mocks = vi.hoisted(() => ({
  trackers: [] as object[],
  completions: [] as object[],
  complete: vi.fn(),
  removeCompletion: vi.fn(),
  restoreCompletion: vi.fn(),
  deleteTracker: vi.fn(),
  restoreTracker: vi.fn(),
  toast: vi.fn(),
  navigate: vi.fn(),
  feel: vi.fn(),
}));
vi.mock('@/lib/feedback', () => ({ feel: mocks.feel }));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('@/lib/collections', () => ({
  useTrackers: () => ({ trackers: mocks.trackers, isLoading: false }),
  useCompletions: () => ({
    byTracker: new Map([['tracker-1', mocks.completions]]),
    isLoading: false,
  }),
  useHome: () => ({ home: { timeZone: 'UTC' }, isLoading: false }),
  trackersCollection: {
    get: (id: string) => mocks.trackers.find((row) => 'id' in row && row.id === id),
  },
  completionsCollection: { values: () => mocks.completions },
}));
vi.mock('@/lib/completions', () => ({
  complete: mocks.complete,
  removeCompletion: mocks.removeCompletion,
  restoreCompletion: mocks.restoreCompletion,
}));
vi.mock('@/components/CompletionSheet/CompletionSheet', () => ({
  CompletionSheet: ({
    request,
    onLogged,
    onRemoved,
  }: {
    request: { kind: string; completionId?: string } | null;
    onLogged: (id: string, on: string) => void;
    onRemoved: (removal: object) => void;
  }) =>
    request && (
      <div role="dialog" aria-label={request.kind}>
        {request.completionId}
        <button type="button" onClick={() => onLogged('completion-past', '2026-11-30')}>
          Log it
        </button>
        <button
          type="button"
          onClick={() => onRemoved({ completion: { completedOn: '2026-11-14' }, removed: {} })}
        >
          Remove entry
        </button>
      </div>
    ),
}));
vi.mock('@/components/TrackerReminders/TrackerReminders', () => ({
  TrackerReminders: ({ dueOn }: { dueOn: string | null }) => (
    <section aria-label="Reminders">{dueOn}</section>
  ),
}));
vi.mock('@/lib/trackers', () => ({
  deleteTracker: mocks.deleteTracker,
  restoreTracker: mocks.restoreTracker,
}));
vi.mock('@/lib/tags', () => ({
  useTags: () => ({
    tags: [
      { id: 'primary-1', name: 'Bedroom', icon: 'bed', color: 'blue', parentId: null },
      { id: 'tag-1', name: 'Weekend', createdAt: '', updatedAt: '' },
    ],
    isLoading: false,
  }),
  useTrackerTagIds: () => ({ tagIds: ['tag-1'], isLoading: false }),
  createTag: vi.fn(),
}));

const sheets = {
  id: 'tracker-1',
  name: 'Bed sheets',
  notes: [{ type: 'paragraph', content: [{ type: 'text', text: 'Spare set in the hall' }] }],
  primaryTagId: 'primary-1',
  scheduleType: 'relative',
  schedule: { every: 14, unit: 'day' },
  leadDays: null,
  escalation: 'steep',
  priority: 'normal',
  durationMinutes: 20,
  energy: 'low',
  deletedAt: null,
  createdAt: '',
  updatedAt: '',
} as Tracker;

const done = (on: string, changes: Partial<Completion> = {}): Completion => ({
  id: `completion-${on}`,
  trackerId: 'tracker-1',
  completedAt: `${on}T12:00:00.000Z`,
  timeKnown: true,
  completedOn: on,
  zone: 'UTC',
  dueOn: null,
  outsideWindow: false,
  initial: false,
  note: null,
  completedBy: null,
  createdAt: `${on}T12:00:00.000Z`,
  ...changes,
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.trackers = [sheets];
  mocks.completions = [done('2026-11-14', { initial: true })];
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-02T12:00:00Z'));
});
afterEach(() => {
  act(closeDetail);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('leads with the status, paired with elapsed time and the last date', () => {
  render(<TrackerDetail trackerId="tracker-1" />);
  expect(screen.getByText('4d overdue')).toBeInTheDocument();
  expect(screen.getByText('18d / 14d · Last Nov 14')).toBeInTheDocument();
  expect(screen.getByText('Every 14 days')).toBeInTheDocument();
  expect(screen.getByText(/Bounce timer\. Resets from when you finish/)).toBeInTheDocument();
  expect(screen.getByText('Saturday, November 28, 2026')).toBeInTheDocument();
  expect(screen.getByText('Bedroom')).toBeInTheDocument();
  expect(screen.getByText('Weekend')).toBeInTheDocument();
  expect(screen.getByText('20 min')).toBeInTheDocument();
  // Its reminders follow the due date it shows.
  expect(screen.getByRole('region', { name: 'Reminders' })).toHaveTextContent('2026-11-28');
  expect(screen.getByText('Low')).toBeInTheDocument();
  expect(screen.getByText('Steep escalation')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Notes' })).toHaveTextContent('Spare set in the hall');
});

it('bounces in one tap, with Undo', () => {
  mocks.complete.mockImplementation(() => {
    mocks.completions = [...mocks.completions, done('2026-12-02', { dueOn: '2026-11-28' })];
    return 'completion-2026-12-02';
  });
  render(<TrackerDetail trackerId="tracker-1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Bounce' }));
  expect(mocks.complete).toHaveBeenCalledWith('tracker-1');
  expect(screen.getByText('Bed sheets bounced.')).toBeInTheDocument();
  // Felt and heard as on Pulse.
  expect(mocks.feel.mock.calls).toEqual([['bounce']]);
  mocks.removeCompletion.mockReturnValueOnce({});
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(mocks.removeCompletion).toHaveBeenCalledWith('completion-2026-12-02');
  expect(screen.queryByText('Bed sheets bounced.')).not.toBeInTheDocument();
  expect(mocks.feel.mock.calls).toEqual([['bounce'], ['undo']]);
});

it('says which date is still due when a tap satisfies nothing', () => {
  const rent = {
    ...sheets,
    name: 'Rent',
    scheduleType: 'fixed_calendar',
    schedule: {
      frequency: 'monthly',
      interval: 1,
      anchor: '2026-01-01',
      startsOn: '2026-11-01',
      earlyDays: null,
      lateDays: null,
      monthDays: [1],
    },
  } as Tracker;
  mocks.trackers = [rent];
  mocks.completions = [done('2026-12-01', { dueOn: '2026-12-01' })];
  mocks.complete.mockImplementation(() => {
    mocks.completions = [...mocks.completions, done('2026-12-02')];
    return 'completion-2026-12-02';
  });
  render(<TrackerDetail trackerId="tracker-1" />);
  expect(screen.getByText('Every month on the 1st · Next Jan 1, 2027')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Bounce' }));
  expect(screen.getByText('Logged. Jan 1, 2027 is still due.')).toBeInTheDocument();
  expect(mocks.feel.mock.calls).toEqual([['logged']]);
});

it('closes for its edit page', () => {
  act(() => openTrackerDetail('tracker-1'));
  render(<TrackerDetail trackerId="tracker-1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Edit' }));
  expect(detailPane.get()).toBeNull();
  expect(mocks.navigate).toHaveBeenCalledWith({
    to: '/trackers/$trackerId/edit',
    params: { trackerId: 'tracker-1' },
  });
});

it('deletes with Undo, and offers a deleted one back', () => {
  const { rerender } = render(<TrackerDetail trackerId="tracker-1" />);
  fireEvent.click(screen.getByRole('button', { name: 'Delete tracker' }));
  expect(mocks.deleteTracker).toHaveBeenCalledWith('tracker-1');
  const [message, { action }] = mocks.toast.mock.lastCall!;
  expect(message).toBe('Bed sheets deleted.');
  action.onClick();
  expect(mocks.restoreTracker).toHaveBeenCalledWith('tracker-1');

  mocks.trackers = [{ ...sheets, deletedAt: '2026-12-02T12:00:00.000Z' }];
  rerender(<TrackerDetail trackerId="tracker-1" />);
  expect(screen.queryByRole('button', { name: 'Bounce' })).not.toBeInTheDocument();
  // A deleted tracker rings nothing, so it offers no reminders.
  expect(screen.queryByRole('region', { name: 'Reminders' })).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
  expect(mocks.restoreTracker).toHaveBeenCalledTimes(2);
});

it('opens as the detail, named after the tracker as it is renamed, and closes once it is gone', () => {
  act(() => openTrackerDetail('tracker-1'));
  expect(detailPane.get()).toMatchObject({ key: 'tracker:tracker-1', title: 'Bed sheets' });
  mocks.trackers = [{ ...sheets, name: 'Sheets' }];
  const { rerender } = render(<div>{detailPane.get()!.content}</div>);
  rerender(<TrackerDetail trackerId="tracker-1" />);
  expect(detailPane.get()?.title).toBe('Sheets');
  mocks.trackers = [];
  rerender(<TrackerDetail trackerId="tracker-1" />);
  expect(detailPane.get()).toBeNull();
});

it('shows its history, logs a past date and corrects an entry, each with Undo', () => {
  mocks.completions = [
    done('2026-11-14', { initial: true }),
    done('2026-11-30', { dueOn: '2026-11-28', note: 'Spare set' }),
  ];
  render(<TrackerDetail trackerId="tracker-1" />);
  const history = screen.getByRole('region', { name: 'History' });
  expect(history).toHaveTextContent('Due Nov 28 · 2 days after due');
  expect(history).toHaveTextContent('Spare set');
  expect(history).toHaveTextContent('Last done, entered with the tracker');

  fireEvent.click(screen.getByRole('button', { name: 'Log past date' }));
  fireEvent.click(screen.getByRole('button', { name: 'Log it' }));
  expect(screen.getByText('Logged Nov 30.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(mocks.removeCompletion).toHaveBeenCalledWith('completion-past');

  fireEvent.click(screen.getByRole('button', { name: 'Entry for Saturday, November 14, 2026' }));
  expect(screen.getByRole('dialog', { name: 'edit' })).toHaveTextContent('completion-2026-11-14');
  fireEvent.click(screen.getByRole('button', { name: 'Remove entry' }));
  expect(screen.getByText('Removed the entry for Nov 14.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(mocks.restoreCompletion).toHaveBeenCalledWith({
    completion: { completedOn: '2026-11-14' },
    removed: {},
  });
});

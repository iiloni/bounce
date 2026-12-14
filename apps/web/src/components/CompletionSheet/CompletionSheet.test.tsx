import type { Completion } from '@bounce/shared';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CompletionSheet } from './CompletionSheet';

const mocks = vi.hoisted(() => ({
  rows: new Map<string, object>(),
  trackers: new Map<string, object>(),
  complete: vi.fn(() => 'completion-new'),
  editCompletion: vi.fn(),
  removeCompletion: vi.fn(),
}));
vi.mock('@/lib/collections', () => ({
  completionsCollection: { get: (id: string) => mocks.rows.get(id) },
  trackersCollection: { get: (id: string) => mocks.trackers.get(id) },
}));
vi.mock('@/lib/useToday', () => ({ useToday: () => '2026-12-03' }));
vi.mock('@/lib/completions', () => ({
  complete: mocks.complete,
  editCompletion: mocks.editCompletion,
  removeCompletion: mocks.removeCompletion,
  completionTime: (row: Completion) => (row.timeKnown ? '08:15' : null),
  doneOn: (on: string, time: string | null) => (time === null ? { on } : { on, time }),
}));

const row: Completion = {
  id: 'completion-1',
  trackerId: 'tracker-1',
  completedAt: '2026-11-20T08:15:00.000Z',
  timeKnown: true,
  completedOn: '2026-11-20',
  zone: 'UTC',
  dueOn: '2026-11-18',
  outsideWindow: false,
  initial: false,
  kind: 'complete',
  note: 'Old note',
  completedBy: null,
  createdAt: '2026-11-20T08:15:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.rows = new Map([[row.id, row]]);
  mocks.trackers = new Map();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

const day = (name: string) => screen.getByRole('button', { name });

it('logs a past date without a time of day, from yesterday by default', () => {
  const onLogged = vi.fn();
  const onClose = vi.fn();
  render(
    <CompletionSheet
      request={{ kind: 'log', trackerId: 'tracker-1', trackerName: 'Bed sheets' }}
      onClose={onClose}
      onLogged={onLogged}
    />,
  );
  expect(screen.getByText('When was Bed sheets done?')).toBeInTheDocument();
  expect(day('Wednesday, December 2, 2026')).toHaveAttribute('aria-pressed', 'true');
  expect(day('Friday, December 4, 2026')).toBeDisabled();
  fireEvent.click(day('Tuesday, December 1, 2026'));
  fireEvent.click(screen.getByRole('button', { name: 'Log it' }));
  expect(mocks.complete).toHaveBeenCalledWith('tracker-1', { on: '2026-12-01' }, null, 'complete');
  expect(onLogged).toHaveBeenCalledWith('completion-new', '2026-12-01');
  expect(onClose).toHaveBeenCalled();
});

it('takes a time of day and a note when they are given', () => {
  render(
    <CompletionSheet
      request={{ kind: 'log', trackerId: 'tracker-1', trackerName: 'Bed sheets' }}
      onClose={() => {}}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Add time of day' }));
  fireEvent.change(screen.getByLabelText('Time of day'), { target: { value: '18:30' } });
  fireEvent.change(screen.getByLabelText('Note'), { target: { value: '  Spare set ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Log it' }));
  expect(mocks.complete).toHaveBeenCalledWith(
    'tracker-1',
    { on: '2026-12-02', time: '18:30' },
    'Spare set',
    'complete',
  );
});

it('logs a use of a usage tracker by default, or a Bounce that starts its count again', () => {
  mocks.trackers = new Map([
    ['razor', { id: 'razor', scheduleType: 'usage', schedule: { every: 5 } }],
  ]);
  const request = { kind: 'log', trackerId: 'razor', trackerName: 'Razor blade' } as const;
  const { unmount } = render(<CompletionSheet request={request} onClose={() => {}} />);
  expect(screen.getByRole('radio', { name: 'Used once' })).toBeChecked();
  fireEvent.click(screen.getByRole('button', { name: 'Log it' }));
  expect(mocks.complete).toHaveBeenLastCalledWith('razor', { on: '2026-12-02' }, null, 'use');
  unmount();
  render(<CompletionSheet request={request} onClose={() => {}} />);
  fireEvent.click(screen.getByRole('radio', { name: 'Bounced, starting the count again' }));
  fireEvent.click(screen.getByRole('button', { name: 'Log it' }));
  expect(mocks.complete).toHaveBeenLastCalledWith('razor', { on: '2026-12-02' }, null, 'complete');
});

it('edits only what changed: a note alone keeps the dates', () => {
  render(<CompletionSheet request={{ kind: 'edit', completionId: row.id }} onClose={() => {}} />);
  expect(screen.getByLabelText('Time of day')).toHaveValue('08:15');
  expect(day('Friday, November 20, 2026')).toHaveAttribute('aria-pressed', 'true');
  fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'New note' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(mocks.editCompletion).toHaveBeenCalledWith(row.id, { note: 'New note' });
});

it('moves an entry to another date, forgetting its time when asked', () => {
  render(<CompletionSheet request={{ kind: 'edit', completionId: row.id }} onClose={() => {}} />);
  fireEvent.click(day('Wednesday, November 18, 2026'));
  fireEvent.click(screen.getByRole('button', { name: 'Remove the time' }));
  fireEvent.change(screen.getByLabelText('Note'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(mocks.editCompletion).toHaveBeenCalledWith(row.id, {
    done: { on: '2026-11-18' },
    note: null,
  });
});

it('writes nothing when nothing changed', () => {
  render(<CompletionSheet request={{ kind: 'edit', completionId: row.id }} onClose={() => {}} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(mocks.editCompletion).not.toHaveBeenCalled();
});

it('removes an entry and hands back what restores it', () => {
  const removal = { completion: row, removed: {} };
  mocks.removeCompletion.mockReturnValue(removal);
  const onRemoved = vi.fn();
  render(
    <CompletionSheet
      request={{ kind: 'edit', completionId: row.id }}
      onClose={() => {}}
      onRemoved={onRemoved}
    />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Remove entry' }));
  expect(mocks.removeCompletion).toHaveBeenCalledWith(row.id);
  expect(onRemoved).toHaveBeenCalledWith(removal);
});

it('says so when the entry was removed meanwhile', () => {
  mocks.rows.clear();
  render(<CompletionSheet request={{ kind: 'edit', completionId: row.id }} onClose={() => {}} />);
  expect(screen.getByText('This entry is no longer there.')).toBeInTheDocument();
});

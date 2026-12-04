import type { Completion, Home, Tracker } from '@bounce/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { byTracker, completion, relativeTracker } from '@/test/trackers';
import { Insights } from './Insights';

const data = vi.hoisted(() => ({
  home: undefined as Home | undefined,
  trackers: [] as Tracker[],
  completions: new Map<string, Completion[]>(),
}));
const launch = vi.hoisted(() => ({ ready: vi.fn() }));

vi.mock('@/lib/collections', () => ({
  useHome: () => ({ home: data.home, isLoading: false }),
  useTrackers: () => ({ trackers: data.trackers, isLoading: false }),
  useCompletions: () => ({ byTracker: data.completions, isLoading: false }),
}));
vi.mock('@/lib/tags', () => ({
  useTags: () => ({ tags: [], isLoading: false }),
  useTrackerTags: () => ({ trackerTags: [], isLoading: false }),
}));
vi.mock('@/lib/launchScreen', () => ({ useLaunchScreenReady: launch.ready }));
vi.mock('@/lib/localRows', () => ({ useLocalRowsReady: () => true }));

const home: Home = {
  id: 'home-1',
  timeZone: 'UTC',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};
const sheets = relativeTracker('Bed sheets', 14);
const filter = relativeTracker('Air filter', 30);

beforeEach(() => {
  Object.assign(data, { home, trackers: [filter, sheets], completions: new Map() });
  launch.ready.mockClear();
});

it('is calm and empty until a tracker has been done after it was made', () => {
  data.completions = byTracker(
    completion(sheets.id, '2026-11-01', null, { initial: true, timeKnown: false }),
  );
  render(<Insights onSelectTracker={() => {}} />);
  expect(screen.getByRole('heading', { name: 'Nothing to describe yet' })).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Drift' })).toBeNull();
  expect(launch.ready).toHaveBeenLastCalledWith(true);
});

it('shows Drift and Completion Rhythm, and opens a tracker from Drift', () => {
  const onSelectTracker = vi.fn();
  data.completions = byTracker(
    completion(sheets.id, '2026-11-01', null, { initial: true, timeKnown: false }),
    // A Tuesday, at 18:30, three days late.
    completion(sheets.id, '2026-11-17', '2026-11-14', { completedAt: '2026-11-17T18:30:00.000Z' }),
    // A Saturday, a day early, with only a date.
    completion(filter.id, '2026-11-28', '2026-11-29', { timeKnown: false }),
  );
  render(<Insights onSelectTracker={onSelectTracker} />);

  const drift = screen.getByRole('region', { name: 'Drift' });
  const rows = within(drift).getAllByRole('button');
  expect(rows.map((row) => row.getAttribute('aria-label'))).toEqual([
    'Bed sheets: 3 days after due on average, from 1 completion',
    'Air filter: 1 day before due on average, from 1 completion',
  ]);
  fireEvent.click(rows[0]!);
  expect(onSelectTracker).toHaveBeenCalledWith(sheets.id);

  const days = screen.getByRole('region', { name: 'By day of week' });
  expect(within(days).getByRole('img')).toHaveAccessibleName(
    'Completions by day of week: 2 in all',
  );
  expect(days).toHaveTextContent('Most often on Tuesday and Saturday.');

  const hours = screen.getByRole('region', { name: 'By time of day' });
  expect(within(hours).getByRole('img')).toHaveAccessibleName(
    'Completions by time of day: 1 in all',
  );
  expect(hours).toHaveTextContent('1 entry logged without a time of day is left out.');

  // History lists every entry, the one made with the tracker too, and opens its tracker.
  const history = screen.getByRole('region', { name: 'History' });
  expect(history).toHaveTextContent('3 entries');
  onSelectTracker.mockClear();
  fireEvent.click(within(history).getAllByRole('button', { name: /^Air filter/ })[0]!);
  expect(onSelectTracker).toHaveBeenCalledWith(filter.id);
});

it('says so when no entry has a time of day', () => {
  data.completions = byTracker(completion(filter.id, '2026-11-28', null, { timeKnown: false }));
  render(<Insights onSelectTracker={() => {}} />);
  expect(screen.getByRole('region', { name: 'Drift' })).toHaveTextContent(
    'Drift shows once a tracker has been done for a due date.',
  );
  const hours = screen.getByRole('region', { name: 'By time of day' });
  expect(within(hours).queryByRole('img')).toBeNull();
  expect(hours).toHaveTextContent('None of these entries has a time of day yet');
});

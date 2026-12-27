import { addDays, type Completion, type Tracker, type TrackerTag } from '@bounce/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { historyEntries } from '@/lib/history';
import { makeTag } from '@/test/tags';
import { byTracker, completion, relativeTracker } from '@/test/trackers';
import { InsightsHistory, LOG_PAGE } from './InsightsHistory';

vi.mock('@/lib/clock', () => ({ formatTime: () => '8:15 AM' }));

const TODAY = '2026-12-03';

const home = makeTag('home', 'Home', null, { icon: 'house', color: 'teal' });
const kitchen = makeTag('kitchen', 'Kitchen', 'home');
const fridge = makeTag('fridge', 'Fridge', 'kitchen');
const garden = makeTag('garden', 'Garden');
const tags = [home, kitchen, fridge, garden];

const sheets = relativeTracker('Bed sheets', 14, { primaryTagId: 'home' });
const coils = relativeTracker('Fridge coils', 180, { primaryTagId: 'garden' });
const lawn = relativeTracker('Lawn', 7, { primaryTagId: 'garden' });
// Fridge coils is also under Home, through a secondary tag deep in its subtree.
const trackerTags: TrackerTag[] = [{ trackerId: coils.id, tagId: 'fridge' }];

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

function show(trackers: Tracker[], rows: Completion[]) {
  const onSelectTracker = vi.fn();
  render(
    <InsightsHistory
      entries={historyEntries(trackers, byTracker(...rows))}
      tags={tags}
      trackerTags={trackerTags}
      today={TODAY}
      onSelectTracker={onSelectTracker}
    />,
    { wrapper: TooltipProvider },
  );
  return { onSelectTracker };
}

const log = () => screen.getByRole('list', { name: 'Log' });
// Finding something by role works out the name of every button or list on the page, which took
// most of the time with a full page of entries. So this and `filterBy` look only where it can be.
const shownEntries = () =>
  Array.from(document.querySelectorAll('ol[aria-label="Log"] [data-entry]')).map((entry) =>
    entry.getAttribute('data-entry'),
  );

function filterBy(trigger: RegExp, option: string) {
  const filters = within(screen.getByRole('group', { name: 'Filters' }));
  fireEvent.click(filters.getByRole('button', { name: trigger }));
  fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: option }));
}

const rows = [
  completion(sheets.id, '2026-12-01', '2026-11-30', {
    completedAt: '2026-12-01T18:00:00.000Z',
    note: 'Flannel ones',
  }),
  completion(lawn.id, '2026-12-01', null, { timeKnown: false }),
  completion(coils.id, '2026-11-12', '2026-11-10', { completedAt: '2026-11-12T08:00:00.000Z' }),
  completion(lawn.id, '2026-11-12', null, { completedAt: '2026-11-12T09:00:00.000Z' }),
];

it('logs every entry by day, newest first, and opens its tracker', () => {
  const { onSelectTracker } = show([sheets, coils, lawn], rows);
  expect(screen.getByText('4 entries')).toBeInTheDocument();
  const days = within(log()).getAllByRole('heading');
  expect(days.map((day) => day.textContent)).toEqual([
    'Dec 1, Tuesday, December 1, 2026',
    'Nov 12, Thursday, November 12, 2026',
  ]);
  const first = screen.getAllByRole('button', { name: /^Bed sheets/ })[0]!;
  expect(first).toHaveTextContent('Bed sheets8:15 AMHomeDue Nov 30 · 1 day after dueFlannel ones');
  fireEvent.click(first);
  expect(onSelectTracker).toHaveBeenCalledWith(sheets.id);
  // Without a time of day, an entry shows none.
  expect(within(log()).getAllByRole('button', { name: /^Lawn/ })[0]!.textContent).not.toContain(
    '8:15 AM',
  );
});

it("filters by a tag's whole subtree, primary or secondary, and by tracker", () => {
  show([sheets, coils, lawn], rows);
  filterBy(/^Tag/, 'Home');
  // Bed sheets is under Home first; Fridge coils has Home / Kitchen / Fridge besides.
  expect(shownEntries()).toEqual(['Bed sheets', 'Fridge coils']);
  expect(screen.getByRole('button', { name: /^Tag.*Home/ })).toBeInTheDocument();

  filterBy(/^Tag/, 'Garden');
  expect(shownEntries()).toEqual(['Lawn', 'Lawn', 'Fridge coils']);
  // The tracker filter offers only what the tag keeps.
  fireEvent.click(screen.getByRole('button', { name: /^Tracker/ }));
  const offered = screen.getByRole('dialog', { name: 'Filter by tracker' });
  expect(
    within(offered)
      .getAllByRole('button')
      .map((option) => option.textContent),
  ).toEqual(['All trackers', 'Fridge coils', 'Lawn']);
  fireEvent.click(within(offered).getByRole('button', { name: 'Lawn' }));
  expect(shownEntries()).toEqual(['Lawn', 'Lawn']);

  // A tag that leaves the tracker out lets go of it.
  filterBy(/^Tag/, 'Home / Kitchen');
  expect(shownEntries()).toEqual(['Fridge coils']);
  expect(screen.getByRole('button', { name: /^Tracker/ })).toHaveTextContent('TrackerAll');

  fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
  expect(shownEntries()).toHaveLength(4);
  expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
});

it('shows only a day picked on the calendar, until it is picked again', () => {
  show([sheets, coils, lawn], rows);
  const calendar = screen.getByRole('region', { name: 'Calendar' });
  const december = within(calendar).getByRole('button', {
    name: 'Tuesday, December 1, 2026, 2 entries',
  });
  fireEvent.click(december);
  expect(december).toHaveAttribute('aria-pressed', 'true');
  expect(shownEntries()).toEqual(['Bed sheets', 'Lawn']);
  expect(screen.getByText('2 entries on Tuesday, December 1, 2026')).toBeInTheDocument();
  fireEvent.click(december);
  expect(shownEntries()).toHaveLength(4);

  fireEvent.click(december);
  fireEvent.click(screen.getByRole('button', { name: 'Every day' }));
  expect(shownEntries()).toHaveLength(4);
});

it("opens on the newest entry's month, which a filter moves, and stops at the oldest's", () => {
  show([sheets, lawn], [completion(sheets.id, '2026-12-01'), completion(lawn.id, '2026-09-20')]);
  const calendar = screen.getByRole('region', { name: 'Calendar' });
  expect(within(calendar).getByText('December 2026')).toBeInTheDocument();
  filterBy(/^Tracker/, 'Lawn');
  expect(within(calendar).getByText('September 2026')).toBeInTheDocument();
  expect(within(calendar).getByRole('button', { name: 'Previous month' })).toBeDisabled();
});

it('draws years of history a page at a time', () => {
  // Five years of weekly entries from three trackers: nearly 800.
  const many = [sheets, coils, lawn].flatMap((tracker, index) =>
    Array.from({ length: 261 }, (_, week) =>
      completion(tracker.id, addDays('2021-12-01', week * 7 + index)),
    ),
  );
  show([sheets, coils, lawn], many);
  expect(screen.getByText(`${many.length} entries`)).toBeInTheDocument();
  expect(shownEntries()).toHaveLength(LOG_PAGE);
  fireEvent.click(
    screen.getByText(`Show ${LOG_PAGE} more of ${many.length - LOG_PAGE}`, { selector: 'button' }),
  );
  expect(shownEntries()).toHaveLength(LOG_PAGE * 2);

  // A filter starts again from the top.
  filterBy(/^Tracker/, 'Lawn');
  expect(shownEntries()).toHaveLength(LOG_PAGE);
  expect(new Set(shownEntries())).toEqual(new Set(['Lawn']));
});

it('says so when nothing matches', () => {
  show([sheets, lawn], [completion(sheets.id, '2026-12-01')]);
  filterBy(/^Tag/, 'Garden');
  expect(screen.getByText('Nothing done matches these filters.')).toBeInTheDocument();
});

it("opens on the newest entry's month after a quiet spell", () => {
  show([lawn], [completion(lawn.id, '2026-09-20')]);
  expect(
    within(screen.getByRole('region', { name: 'Calendar' })).getByText('September 2026'),
  ).toBeInTheDocument();
});

import type { Completion, Home, Reminder, Tag, Tracker } from '@bounce/shared';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { updateSyncStatus } from '@/lib/syncStatus';
import { openTrackerId } from '@/lib/trackerView';
import { makeTag } from '@/test/tags';
import { byTracker, completion, onceReminder, relativeTracker } from '@/test/trackers';
import { Pulse } from './Pulse';

const TODAY = '2026-12-03';

const data = vi.hoisted(() => ({
  home: undefined as Home | undefined,
  homeLoading: false,
  trackers: [] as Tracker[],
  trackersLoading: false,
  completions: new Map<string, Completion[]>(),
  reminders: [] as Reminder[],
  tags: [] as Tag[],
  tagsLoading: false,
}));
const launch = vi.hoisted(() => ({ localRows: true, ready: vi.fn() }));
const bounce = vi.hoisted(() => vi.fn());
const outcome = vi.hoisted(() => ({ kind: 'satisfies' as string }));

vi.mock('@/lib/collections', () => ({
  remindersCollection: {},
  useHome: () => ({ home: data.home, isLoading: data.homeLoading }),
  useTrackers: () => ({ trackers: data.trackers, isLoading: data.trackersLoading }),
  useCompletions: () => ({ byTracker: data.completions, isLoading: false }),
}));
vi.mock('@/lib/tags', () => ({
  useTags: () => ({ tags: data.tags, isLoading: data.tagsLoading }),
}));
vi.mock('@tanstack/react-db', () => ({ useLiveQuery: () => ({ data: data.reminders }) }));
vi.mock('@/lib/clock', () => ({
  useToday: () => TODAY,
  useMinute: () => Date.parse(`${TODAY}T09:00:00.000Z`),
  formatTime: () => '5:00 PM',
}));
vi.mock('@/lib/bounce', () => ({ bounce, BOUNCE_TOAST_MS: 6000 }));
vi.mock('@/lib/completions', () => ({
  outcomeOf: () => ({ kind: outcome.kind }),
  removeCompletion,
}));
vi.mock('@/lib/launchScreen', () => ({ useLaunchScreenReady: launch.ready }));
vi.mock('@/lib/localRows', () => ({ useLocalRowsReady: () => launch.localRows }));
const toast = vi.hoisted(() => vi.fn());
const removeCompletion = vi.hoisted(() => vi.fn());
vi.mock('sonner', () => ({ toast }));
vi.mock('@/components/CompletionSheet/CompletionSheet', () => ({
  CompletionSheet: ({
    request,
    onLogged,
  }: {
    request: { trackerName: string } | null;
    onLogged: (id: string, on: string) => void;
  }) =>
    request && (
      <button type="button" onClick={() => onLogged('completion-past', '2026-11-30')}>
        Log {request.trackerName}
      </button>
    ),
}));
vi.mock('@/components/CompletionNote/CompletionNote', () => ({
  CompletionNote: ({ completionId }: { completionId: string | null }) =>
    completionId && <p>Note for {completionId}</p>,
}));

const home: Home = {
  id: 'home-1',
  timeZone: 'UTC',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

const sheets = relativeTracker('Bed sheets', 14);
const filter = relativeTracker('Water filter', 60);
const fridge = relativeTracker('Fridge', 30);
const vacuum = relativeTracker('Vacuum', 7);

beforeEach(() => {
  Object.assign(data, {
    home,
    homeLoading: false,
    trackers: [sheets, filter, fridge, vacuum],
    trackersLoading: false,
    completions: byTracker(
      completion(sheets.id, '2026-11-16'),
      completion(fridge.id, '2026-11-06'),
      completion(vacuum.id, '2026-12-01'),
    ),
    reminders: [],
    tags: [],
    tagsLoading: false,
  });
  launch.localRows = true;
  launch.ready.mockClear();
  bounce.mockReset();
  outcome.kind = 'satisfies';
  updateSyncStatus({ offline: false, signedOut: false, incompatibility: null });
});

const region = (name: RegExp) => screen.getByRole('region', { name });
const heading = (name: RegExp) => screen.getByRole('heading', { level: 2, name });
/** The cards a section shows, in order, leaving out any fading away. */
const cardsOf = (section: string) => [
  ...document.querySelectorAll<HTMLElement>(
    `[data-masonry="card"][data-group="${section}"]:not([data-exiting]) article`,
  ),
];
const names = (section: string) => cardsOf(section).map((card) => card.getAttribute('aria-label'));

it('shows Home Freshness, then each section with its count, Fresh collapsed', () => {
  render(<Pulse />);
  expect(region(/^Home Freshness$/)).toHaveTextContent(/\d+%/);
  expect(heading(/^Needs Bounce/)).toHaveTextContent('Needs Bounce2');
  expect(names('needsBounce')).toEqual(['Bed sheets', 'Water filter']);
  expect(heading(/^Coming Up/)).toHaveTextContent('Coming Up1');
  expect(names('comingUp')).toEqual(['Fridge']);
  // In the catalog's masonry, as lanes: each card in its section's group.
  expect(cardsOf('needsBounce')[0]).toHaveAttribute('data-section', 'needsBounce');

  const fresh = screen.getByRole('button', { name: /^Fresh/ });
  expect(fresh).toHaveAttribute('aria-expanded', 'false');
  expect(fresh).toHaveTextContent('1');
  expect(screen.queryByRole('article', { name: 'Vacuum' })).not.toBeInTheDocument();
  fireEvent.click(fresh);
  expect(fresh).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('article', { name: 'Vacuum' })).toHaveTextContent('In 5d');
});

it('reads well without Home Freshness, when the setting hides it or nothing counts', () => {
  const { rerender } = render(<Pulse showHomeFreshness={false} />);
  expect(screen.queryByRole('region', { name: 'Home Freshness' })).not.toBeInTheDocument();
  expect(heading(/^Needs Bounce/)).toBeInTheDocument();
  data.trackers = [filter];
  rerender(<Pulse />);
  expect(screen.queryByRole('region', { name: 'Home Freshness' })).not.toBeInTheDocument();
});

it('says so calmly when nothing needs a bounce, and when there is nothing at all', () => {
  data.trackers = [vacuum];
  const { rerender } = render(<Pulse />);
  expect(heading(/^Needs Bounce/).parentElement).toHaveTextContent(
    'Nothing needs a bounce right now.',
  );
  expect(names('needsBounce')).toEqual([]);
  expect(screen.queryByRole('heading', { name: /^Coming Up/ })).not.toBeInTheDocument();
  data.trackers = [];
  rerender(<Pulse />);
  expect(screen.getByText('Nothing to bounce yet')).toBeInTheDocument();
});

it('bounces from a card and offers a note after it', async () => {
  bounce.mockImplementation((_tracker, { onAddNote }) => onAddNote('completion-1'));
  render(<Pulse />);
  fireEvent.click(screen.getByRole('button', { name: 'Bounce Bed sheets' }));
  expect(bounce).toHaveBeenCalledWith(sheets, expect.anything());
  expect(await screen.findByText('Note for completion-1')).toBeInTheDocument();
});

/** Bounces Bed sheets today, as the device's collection would take it. */
function bounceSheetsToday() {
  bounce.mockImplementation(() => {
    data.completions = byTracker(
      ...[...data.completions.values()].flat(),
      completion(sheets.id, TODAY),
    );
    return 'completion-1';
  });
  fireEvent.click(screen.getByRole('button', { name: 'Bounce Bed sheets' }));
}

it('holds a bounced card in place while its meter resets, then moves it on', async () => {
  render(<Pulse />);
  bounceSheetsToday();
  // It shows its new state where it was, and its meter plays the reset.
  expect(names('needsBounce')).toEqual(['Bed sheets', 'Water filter']);
  const card = screen.getByRole('article', { name: 'Bed sheets' });
  expect(card).toHaveAttribute('data-section', 'needsBounce');
  expect(card).toHaveTextContent('In 14d');
  expect(within(card).getByRole('img')).toHaveAccessibleName('Meter: well before the due line');
  // Home Freshness % rises at once.
  await waitFor(() => expect(names('needsBounce')).toEqual(['Water filter']), {
    timeout: 3000,
  });
  expect(screen.getByRole('button', { name: /^Fresh/ })).toHaveTextContent('2');
});

it('moves nothing and holds nothing for a tap that satisfies nothing', () => {
  outcome.kind = 'satisfiesNothing';
  bounce.mockReturnValue('completion-1');
  render(<Pulse />);
  fireEvent.click(screen.getByRole('button', { name: 'Bounce Bed sheets' }));
  const card = screen.getByRole('article', { name: 'Bed sheets' });
  expect(card).toHaveTextContent('3d overdue');
  expect(card.querySelector('[data-meter]')).not.toHaveAttribute('data-reset');
});

it('shows a pending one-off reminder on its card', () => {
  data.reminders = [onceReminder(sheets.id, '2026-12-05T17:00', TODAY)];
  render(<Pulse />);
  expect(screen.getByRole('article', { name: 'Bed sheets' })).toHaveTextContent(
    'Reminder Sat 5:00 PM',
  );
});

it('says it is loading until the first sync, unless there is no connection to wait on', () => {
  data.home = undefined;
  data.homeLoading = true;
  data.trackers = [];
  data.trackersLoading = true;
  const { rerender } = render(<Pulse />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading your home…');
  updateSyncStatus({ offline: true });
  rerender(<Pulse />);
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
});

it('holds the launch screen until the device’s rows are on the page', () => {
  launch.localRows = false;
  const { rerender } = render(<Pulse />);
  expect(launch.ready).toHaveBeenLastCalledWith(false);
  launch.localRows = true;
  rerender(<Pulse />);
  expect(launch.ready).toHaveBeenLastCalledWith(true);
});

it('logs a past date from a card’s button, with Undo', () => {
  render(<Pulse />);
  fireEvent.click(screen.getByRole('button', { name: 'Log past date for Bed sheets' }));
  fireEvent.click(screen.getByRole('button', { name: 'Log Bed sheets' }));
  const [message, { action }] = toast.mock.lastCall!;
  expect(message).toBe('Logged Bed sheets for Nov 30');
  action.onClick();
  expect(removeCompletion).toHaveBeenCalledWith('completion-past');
});

it('marks the card of the tracker open beside the page', () => {
  openTrackerId.set(fridge.id);
  try {
    render(<Pulse />);
    expect(screen.getByRole('article', { name: 'Fridge' })).toHaveAttribute('data-open', 'true');
    expect(screen.getByRole('article', { name: 'Bed sheets' })).not.toHaveAttribute('data-open');
  } finally {
    act(() => openTrackerId.set(null));
  }
});

it('opens a tracker’s detail from a tap on its card', () => {
  const onSelectTracker = vi.fn();
  render(<Pulse onSelectTracker={onSelectTracker} />);
  fireEvent.click(within(screen.getByRole('article', { name: 'Fridge' })).getByText('Due in 3d'));
  expect(onSelectTracker).toHaveBeenCalledExactlyOnceWith(fridge.id);
});

it('wears each card in its primary tag’s root color, and leaves the rest neutral', () => {
  const home = makeTag('tag-home', 'Home', null, { color: 'teal' });
  const bedroom = makeTag('tag-bedroom', 'Bedroom', home.id);
  const plain = makeTag('tag-plain', 'Plain');
  data.tags = [home, bedroom, plain];
  data.trackers = [
    { ...sheets, primaryTagId: bedroom.id },
    { ...filter, primaryTagId: plain.id },
    fridge,
  ];
  render(<Pulse />);
  expect(screen.getByRole('article', { name: 'Bed sheets' })).toHaveAttribute('data-color', 'teal');
  expect(screen.getByRole('article', { name: 'Water filter' })).not.toHaveAttribute('data-color');
  expect(screen.getByRole('article', { name: 'Fridge' })).not.toHaveAttribute('data-color');
});

it('waits for the tags of a home whose trackers have them, so no card is drawn neutral first', () => {
  updateSyncStatus({ offline: false, signedOut: false, incompatibility: null });
  data.tagsLoading = true;
  data.trackers = [{ ...sheets, primaryTagId: 'tag-home' }, filter];
  const { rerender } = render(<Pulse />);
  expect(screen.getByRole('status')).toHaveTextContent('Loading your home…');
  expect(launch.ready).toHaveBeenLastCalledWith(false);

  data.tagsLoading = false;
  data.tags = [makeTag('tag-home', 'Home', null, { color: 'teal' })];
  rerender(<Pulse />);
  expect(screen.getByRole('article', { name: 'Bed sheets' })).toHaveAttribute('data-color', 'teal');
  expect(launch.ready).toHaveBeenLastCalledWith(true);
});

it('does not wait for tags when no tracker has a primary tag', () => {
  data.tagsLoading = true;
  render(<Pulse />);
  expect(screen.getByRole('article', { name: 'Bed sheets' })).not.toHaveAttribute('data-color');
});

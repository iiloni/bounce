import type { Completion, Reminder, Tracker } from '@bounce/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { closeTracker, openTrackerId } from '@/lib/trackerView';
import { openTrackerDetail, TrackerDetailHost } from './TrackerDetail';

// Panels and fields change at once: jsdom runs no exit animation for AnimatePresence to wait on.
vi.mock('motion/react', async (original) => ({
  ...(await original<typeof import('motion/react')>()),
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
}));

const mocks = vi.hoisted(() => ({
  search: {} as { tracker?: string },
  navigate: vi.fn(),
  back: vi.fn(),
  trackers: [] as object[],
  completions: [] as object[],
  reminders: [] as object[],
  bounce: vi.fn(),
  logUse: vi.fn(),
  editTracker: vi.fn(),
  deleteTracker: vi.fn(),
  restoreTracker: vi.fn(),
  removeCompletion: vi.fn(),
  restoreCompletion: vi.fn(),
  toast: vi.fn(),
}));
vi.mock('@tanstack/react-router', () => ({
  useSearch: () => mocks.search,
  useNavigate: () => mocks.navigate,
  useRouter: () => ({ history: { back: mocks.back } }),
}));
vi.mock('sonner', () => ({ toast: Object.assign(mocks.toast, { error: vi.fn() }) }));
vi.mock('@/lib/bounce', () => ({ bounce: mocks.bounce, logUse: mocks.logUse }));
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
  removeCompletion: mocks.removeCompletion,
  restoreCompletion: mocks.restoreCompletion,
}));
vi.mock('@/lib/trackers', () => ({
  editTracker: mocks.editTracker,
  deleteTracker: mocks.deleteTracker,
  restoreTracker: mocks.restoreTracker,
  saveNotes: vi.fn(),
}));
vi.mock('@/lib/reminders', () => ({
  useTrackerReminders: () => ({ reminders: mocks.reminders, isLoading: false }),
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
  setPrimaryTag: vi.fn(),
  setSecondaryTag: vi.fn(),
  createTag: vi.fn(),
}));
// The tag pickers, the entry form and the reminders have their own tests; here they say what
// they were opened on.
vi.mock('@/components/TrackerForm/TrackerFields', async (original) => ({
  ...(await original<typeof import('@/components/TrackerForm/TrackerFields')>()),
  TagFields: () => <p>Tag pickers</p>,
}));
vi.mock('@/components/CompletionSheet/CompletionSheet', () => ({
  CompletionForm: ({
    request,
    onClose,
  }: {
    request: { kind: string; completionId?: string };
    onClose: () => void;
  }) => (
    <div>
      Entry form: {request.kind} {request.completionId}
      <button type="button" onClick={onClose}>
        Close entry
      </button>
    </div>
  ),
}));
vi.mock('@/components/TrackerReminders/TrackerReminders', () => ({
  TrackerReminders: ({
    dueOn,
    onOpen,
  }: {
    dueOn: string | null;
    onOpen: (reminderId: string) => void;
  }) => (
    <section aria-label="Tracker reminders">
      {dueOn}
      <button type="button" onClick={() => onOpen('reminder-1')}>
        Open reminder
      </button>
    </section>
  ),
  RemindersPanel: ({ request }: { request: { kind: string; reminderId?: string } | null }) => (
    <p>Reminders panel: {request ? `${request.kind} ${request.reminderId ?? ''}` : 'list'}</p>
  ),
  PanelHeading: ({ title, after }: { title: string; after?: ReactNode }) => (
    <div>
      <h2>{title}</h2>
      {after}
    </div>
  ),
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
  kind: 'complete',
  note: null,
  completedBy: null,
  createdAt: `${on}T12:00:00.000Z`,
  ...changes,
});

/** A screen too small to split, where the view covers it. */
const COVERING = { split: false, detailWidth: 0 };
/** A screen that splits, with the pane beside the page. */
const SPLIT = { split: true, detailWidth: 600 };

const host = (layout = COVERING) => (
  <TooltipProvider>
    <TrackerDetailHost layout={layout} />
  </TooltipProvider>
);

/** The view, opened by the address as a reload or a notification opens it. */
function show(id = 'tracker-1', layout = COVERING) {
  mocks.search = { tracker: id };
  return render(host(layout));
}

const view = () => screen.getByRole('dialog', { name: 'Bed sheets' });
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const pressEscape = (target: Element | Document = document) =>
  fireEvent.keyDown(target, { key: 'Escape' });

/** Where the router was asked to go: the tracker the search names, and how. */
function navigated() {
  const [{ search, replace }] = mocks.navigate.mock.lastCall!;
  return { tracker: search({ page: 'kept' }), replace };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.search = {};
  mocks.trackers = [sheets];
  mocks.completions = [done('2026-11-14', { initial: true })];
  mocks.reminders = [];
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-02T12:00:00Z'));
});
afterEach(() => {
  act(closeTracker);
  openTrackerId.set(null);
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('the tracker view', () => {
  it('shows nothing while no tracker is open', () => {
    render(host());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(openTrackerId.get()).toBeNull();
  });

  it('is a view named after the tracker, with its status, details, notes and history', () => {
    show();
    expect(openTrackerId.get()).toBe('tracker-1');
    const dialog = view();
    expect(dialog).toHaveFocus();
    expect(within(dialog).getByRole('textbox', { name: 'Name' })).toHaveValue('Bed sheets');
    expect(screen.getByText('4d overdue')).toBeInTheDocument();
    expect(screen.getByText('18d / 14d · Last Nov 14')).toBeInTheDocument();

    const details = screen.getByRole('region', { name: 'Details' });
    expect(details).toHaveTextContent('Every 14 days');
    // Its dates as far off as they are, with the day itself beside.
    expect(details).toHaveTextContent('Due4 days ago · Nov 28');
    expect(details).toHaveTextContent('Last done3 weeks ago · Nov 14');
    expect(within(details).getByText('4 days ago').closest('time')).toHaveAttribute(
      'title',
      'Saturday, November 28, 2026',
    );
    expect(details).toHaveTextContent('Bedroom');
    expect(details).toHaveTextContent('Weekend');
    expect(details).toHaveTextContent('20 min · Low energy');
    expect(details).toHaveTextContent('Steep escalation');
    // Its reminders follow the due date it shows.
    expect(screen.getByRole('region', { name: 'Tracker reminders' })).toHaveTextContent(
      '2026-11-28',
    );
    expect(screen.getByRole('region', { name: 'Notes' })).toHaveTextContent(
      'Spare set in the hall',
    );
    expect(screen.getByRole('region', { name: 'History' })).toHaveTextContent(
      'Last done, entered with the tracker',
    );
    expect(screen.getByRole('toolbar', { name: 'Tracker actions' })).toBeInTheDocument();
  });

  it('shows a tracker with no schedule by when it was done, with no meter, due date or timing', () => {
    mocks.trackers = [{ ...sheets, scheduleType: 'none', schedule: {} }];
    mocks.completions = [done('2026-11-14', { initial: true }), done('2026-11-27')];
    show();
    expect(screen.getByText('5d ago')).toBeInTheDocument();
    expect(screen.getByText('No schedule · Last Nov 27')).toBeInTheDocument();
    expect(view().querySelector('[data-meter]')).toBeNull();
    const details = screen.getByRole('region', { name: 'Details' });
    expect(details).toHaveTextContent('No schedule');
    expect(details).not.toHaveTextContent(/Due\b/);
    expect(details).toHaveTextContent('Last done5 days ago · Nov 27');
    expect(screen.queryByRole('button', { name: 'Edit timing & severity' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit schedule' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Tracker reminders' })).toHaveTextContent(/^Open/);
    expect(screen.getByRole('region', { name: 'History' })).toHaveTextContent('Nov 27');
    expect(screen.getByRole('button', { name: 'Log past date' })).toBeInTheDocument();
  });

  it('counts a usage counter’s uses, since its last Bounce only once there was one', () => {
    const razor = { ...sheets, scheduleType: 'usage' as const, schedule: { every: 5, lead: 2 } };
    mocks.trackers = [razor];
    mocks.completions = [
      done('2026-11-20', { kind: 'use', id: 'use-1' }),
      done('2026-11-21', { kind: 'use', id: 'use-2' }),
    ];
    show();
    const details = screen.getByRole('region', { name: 'Details' });
    expect(details).toHaveTextContent('Uses2 of 5');
    expect(details).not.toHaveTextContent('since its last Bounce');
    expect(details).toHaveTextContent('Lead 2 uses');
    press('Log a use');
    expect(mocks.logUse).toHaveBeenCalledWith(razor, { onAddNote: expect.any(Function) });
    cleanup();
    act(closeTracker);
    mocks.completions = [done('2026-11-14'), done('2026-11-20', { kind: 'use', id: 'use-1' })];
    show();
    expect(screen.getByRole('region', { name: 'Details' })).toHaveTextContent(
      'Uses1 of 5 since its last Bounce',
    );
  });

  it('opens from anywhere through the router, and Close goes back the way it came', () => {
    const { rerender } = render(host());
    act(() => openTrackerDetail('tracker-1'));
    expect(navigated()).toEqual({
      tracker: { page: 'kept', tracker: 'tracker-1' },
      replace: false,
    });
    mocks.search = { tracker: 'tracker-1' };
    rerender(host());
    press('Close');
    expect(mocks.back).toHaveBeenCalledOnce();
    expect(openTrackerId.get()).toBeNull();
  });

  it('closes a view the address opened by replacing its entry', () => {
    show();
    press('Close');
    expect(mocks.back).not.toHaveBeenCalled();
    expect(navigated()).toEqual({ tracker: { page: 'kept', tracker: undefined }, replace: true });
  });

  it('closes on Escape, unless something in it took the key first', () => {
    show();
    const event = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    event.preventDefault();
    document.dispatchEvent(event);
    expect(mocks.navigate).not.toHaveBeenCalled();
    pressEscape();
    expect(mocks.navigate).toHaveBeenCalledOnce();
    expect(navigated().tracker).toEqual({ page: 'kept', tracker: undefined });
  });

  it('puts Timing & Severity away when another device takes the schedule away', () => {
    const { rerender } = show();
    press('Edit timing & severity');
    expect(screen.getByRole('form', { name: 'Edit timing & severity' })).toBeInTheDocument();
    mocks.trackers = [{ ...sheets, scheduleType: 'none', schedule: {} }];
    rerender(host());
    expect(screen.queryByRole('form', { name: 'Edit timing & severity' })).toBeNull();
    expect(view()).toBeInTheDocument();
  });

  it('closes once its tracker is gone', () => {
    const { rerender } = show();
    mocks.trackers = [];
    rerender(host());
    expect(navigated()).toEqual({ tracker: { page: 'kept', tracker: undefined }, replace: true });
  });

  it('closes a tracker that is not here as the shell first opens it', () => {
    mocks.trackers = [];
    show();
    expect(navigated()).toEqual({ tracker: { page: 'kept', tracker: undefined }, replace: true });
  });

  it('deletes the tracker, closes, and offers it back', () => {
    show();
    press('Delete tracker');
    expect(mocks.deleteTracker).toHaveBeenCalledWith('tracker-1');
    expect(openTrackerId.get()).toBeNull();
    expect(mocks.navigate).toHaveBeenCalledOnce();
    const [message, { action }] = mocks.toast.mock.lastCall!;
    expect(message).toBe('Bed sheets deleted.');
    expect(action.label).toBe('Undo');
    action.onClick();
    expect(mocks.restoreTracker).toHaveBeenCalledWith('tracker-1');
  });

  it('shows a deleted tracker as deleted, with Restore its only action', () => {
    mocks.trackers = [{ ...sheets, deletedAt: '2026-12-02T12:00:00.000Z' }];
    show();
    expect(screen.getByRole('status')).toHaveTextContent(/^Deleted\./);
    expect(screen.getByRole('heading', { level: 1, name: 'Bed sheets' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Name' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete tracker' })).toBeNull();
    expect(screen.queryByRole('toolbar', { name: 'Tracker actions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Bounce' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Edit schedule' })).toBeNull();
    // A deleted tracker rings nothing, so it shows no reminders.
    expect(screen.queryByRole('region', { name: 'Tracker reminders' })).toBeNull();
    press('Restore');
    expect(mocks.restoreTracker).toHaveBeenCalledWith('tracker-1');
  });

  it('renames the tracker from its title', () => {
    show();
    const name = screen.getByRole('textbox', { name: 'Name' });
    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: '  Sheets ' } });
    fireEvent.blur(name);
    expect(mocks.editTracker).toHaveBeenCalledWith('tracker-1', { changes: { name: 'Sheets' } });

    // Escape puts the name back, and leaves the tracker open.
    mocks.editTracker.mockClear();
    fireEvent.focus(name);
    fireEvent.change(name, { target: { value: 'Something else' } });
    pressEscape(name);
    expect(name).toHaveValue('Bed sheets');
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(mocks.editTracker).not.toHaveBeenCalled();
  });

  it('opens a detail’s fields in the dock, which Escape puts away without closing the view', () => {
    show();
    press('Edit schedule');
    const panel = within(view()).getByRole('region', { name: 'Schedule' });
    const form = within(panel).getByRole('form', { name: 'Edit schedule' });
    // Its chosen options wear the tracker's color, as a note's do in Catch.
    expect(panel).toHaveAttribute('data-color', 'blue');
    expect(panel).toHaveClass('chosen-tint');
    // The details stay where they are, the row marked as the one being changed.
    expect(screen.getByRole('button', { name: 'Edit schedule' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    pressEscape(within(form).getByLabelText('Every'));
    expect(screen.queryByRole('form', { name: 'Edit schedule' })).toBeNull();
    expect(view()).toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();

    press('Edit duration and energy');
    expect(screen.getByRole('form', { name: 'Edit duration and energy' })).toBeInTheDocument();
    press('Cancel');
    press('Edit timing & severity');
    expect(screen.getByRole('form', { name: 'Edit timing & severity' })).toBeInTheDocument();
    // What each field means is a tap away, in place of the fields, and another tap brings them back.
    press('What these mean');
    expect(screen.getByText(/moves to Coming Up/)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Escalation' })).toBeNull();
    press('What these mean');
    expect(screen.getByRole('group', { name: 'Escalation' })).toBeInTheDocument();
    // Close, in the panel's corner, puts it away without scrolling to Cancel.
    press('Close timing & severity');
    expect(screen.queryByRole('form', { name: 'Edit timing & severity' })).toBeNull();
    expect(view()).toBeInTheDocument();
  });
});

/** A finger pulling the view's scroller down from its top, far enough to close it. */
function pull(scroller: Element) {
  fireEvent.touchStart(scroller, { touches: [{ clientX: 100, clientY: 200 }] });
  fireEvent.touchMove(scroller, { touches: [{ clientX: 100, clientY: 240 }] });
  fireEvent.touchMove(scroller, { touches: [{ clientX: 100, clientY: 360 }] });
  fireEvent.touchEnd(scroller, { touches: [] });
}

const scroller = () => {
  const element = document.querySelector('[data-tracker-scroll]');
  if (!element) throw new Error('No scroller');
  return element;
};

describe('pulling the view away', () => {
  it('closes the view over the screen, as Close does', () => {
    show();
    pull(scroller());
    expect(navigated()).toEqual({ tracker: { page: 'kept', tracker: undefined }, replace: true });
  });

  it('leaves it open while a panel of its dock is open', () => {
    show();
    press('Tags');
    pull(scroller());
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('leaves it open when the press that starts the pull folds a panel away', () => {
    show();
    press('Tags');
    const target = scroller();
    fireEvent.pointerDown(target);
    expect(screen.queryByRole('region', { name: 'Tags' })).toBeNull();
    pull(target);
    expect(mocks.navigate).not.toHaveBeenCalled();
    // The next one pulls.
    fireEvent.pointerDown(target);
    pull(target);
    expect(mocks.navigate).toHaveBeenCalledOnce();
  });

  it('leaves it open while its notes are being edited', () => {
    show();
    const editor = document.createElement('div');
    editor.setAttribute('contenteditable', 'true');
    view().append(editor);
    pull(scroller());
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('leaves its name to be changed', () => {
    show();
    pull(within(view()).getByRole('textbox', { name: 'Name' }));
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('stays in the pane beside the page', () => {
    show('tracker-1', SPLIT);
    pull(scroller());
    expect(mocks.navigate).not.toHaveBeenCalled();
  });
});

describe('the tracker view beside the page', () => {
  it('is the same view, in the pane beside the page, with its own dock', () => {
    show('tracker-1', SPLIT);
    expect(screen.queryByRole('dialog')).toBeNull();
    const pane = screen.getByRole('complementary', { name: 'Bed sheets' });
    expect(pane.closest('[data-detail-pane]')).not.toBeNull();
    expect(document.activeElement).toBe(pane);
    expect(within(pane).getByRole('textbox', { name: 'Name' })).toHaveValue('Bed sheets');
    expect(within(pane).getByRole('toolbar', { name: 'Tracker actions' })).toBeInTheDocument();
    expect(within(pane).getByRole('button', { name: 'Bounce' })).toBeInTheDocument();
  });

  it('closes on Escape from within the pane, but leaves the page its own', () => {
    const page = document.createElement('input');
    document.body.append(page);
    show('tracker-1', SPLIT);
    pressEscape(page);
    expect(mocks.navigate).not.toHaveBeenCalled();
    pressEscape(screen.getByRole('complementary', { name: 'Bed sheets' }));
    expect(navigated()).toEqual({ tracker: { page: 'kept', tracker: undefined }, replace: true });
    page.remove();
  });
});

describe('the tracker’s dock', () => {
  it('bounces in one tap, and its note opens the entry', () => {
    show();
    press('Bounce');
    expect(mocks.bounce).toHaveBeenCalledWith(sheets, { onAddNote: expect.any(Function) });
    const [, { onAddNote }] = mocks.bounce.mock.lastCall!;
    act(() => onAddNote('completion-new'));
    expect(screen.getByRole('region', { name: 'Edit entry' })).toHaveTextContent(
      'Entry form: edit completion-new',
    );
  });

  it('grows each action’s panel, one at a time, and Escape folds it without closing the view', () => {
    show();
    const action = (name: string) => screen.getByRole('button', { name });

    press('Tags');
    expect(action('Tags')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('region', { name: 'Tags' })).toHaveTextContent('Tag pickers');

    // With none set, the bell adds one.
    press('Add reminder');
    expect(action('Tags')).toHaveAttribute('aria-expanded', 'false');
    expect(action('Add reminder')).toHaveAttribute('aria-expanded', 'true');
    expect(screen.queryByRole('region', { name: 'Tags' })).toBeNull();
    expect(screen.getByRole('region', { name: 'Reminders' })).toHaveTextContent(
      'Reminders panel: list',
    );

    press('Log past date');
    expect(screen.getByRole('region', { name: 'Log past date' })).toHaveTextContent(
      'Entry form: log',
    );
    press('Close entry');
    expect(screen.queryByRole('region', { name: 'Log past date' })).toBeNull();

    press('Log past date');
    // A second press folds it.
    press('Log past date');
    expect(action('Log past date')).toHaveAttribute('aria-expanded', 'false');

    press('Tags');
    pressEscape();
    expect(screen.queryByRole('region', { name: 'Tags' })).toBeNull();
    expect(view()).toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it('folds a panel on a tap outside the dock', () => {
    show();
    press('Tags');
    fireEvent.pointerDown(screen.getByRole('region', { name: 'Notes' }));
    expect(screen.queryByRole('region', { name: 'Tags' })).toBeNull();
  });

  it('names the bell Reminders once one is set', () => {
    mocks.reminders = [{ id: 'reminder-1' } as Reminder];
    show();
    press('Reminders');
    expect(screen.getByRole('region', { name: 'Reminders' })).toBeInTheDocument();
  });

  it('opens the panels from the view: Edit tags, a reminder and a history entry', () => {
    show();
    press('Edit tags');
    expect(screen.getByRole('region', { name: 'Tags' })).toBeInTheDocument();

    press('Open reminder');
    expect(screen.getByRole('region', { name: 'Reminders' })).toHaveTextContent(
      'Reminders panel: edit reminder-1',
    );

    press('Entry for Saturday, November 14, 2026');
    expect(screen.getByRole('region', { name: 'Edit entry' })).toHaveTextContent(
      'Entry form: edit completion-2026-11-14',
    );
  });
});

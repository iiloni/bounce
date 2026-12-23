import type { Tag } from '@bounce/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { trackerFormDock } from '@/lib/trackerFormDock';
import { makeTag } from '@/test/tags';
import { TrackerForm } from './TrackerForm';

// Steps change at once: jsdom runs no exit animation for AnimatePresence to wait on.
vi.mock('motion/react', async (original) => ({
  ...(await original<typeof import('motion/react')>()),
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
}));

// No test here is about a hint, and a new tag's sheet has a tooltip on each of its many icons.
vi.mock('@/components/Hint/Hint', () => ({
  Hint: ({ children }: { children: ReactNode }) => children,
}));

const mocks = vi.hoisted(() => ({
  createTracker: vi.fn(() => 'new-id'),
  createTag: vi.fn((name: string) => (name === 'Car' ? 'primary-new' : 'tag-new')),
  tags: [] as Tag[],
}));
vi.mock('@/lib/trackers', () => ({
  createTracker: mocks.createTracker,
}));
vi.mock('@/lib/tags', () => ({
  useTags: () => ({ tags: mocks.tags, isLoading: false }),
  createTag: mocks.createTag,
  updateTag: vi.fn(),
}));

const TODAY = '2026-12-02';
const KITCHEN = makeTag('primary-1', 'Kitchen', null, {
  icon: 'utensils',
  color: 'green',
  position: 'a0',
});
const QUICK = makeTag('tag-1', 'Quick');

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  mocks.tags = [KITCHEN, QUICK];
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const onDone = vi.fn();
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const choose = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
/** Picks a primary tag: a swatch, or a tag in the open branch. */
const pick = (name: string) => press(name);
const toggle = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole('button', { name }));
/** A press, and then a moment, after which Create on a new step can be pressed. */
const tap = (name: string | RegExp) => {
  press(name);
  act(() => vi.runOnlyPendingTimers());
};
const create = () => tap('Create tracker');
const next = () => tap('Next');
/** Names the tracker and moves on to how often. */
const named = (name: string) => {
  type('Name', name);
  next();
};
/** Goes on from Last Done to one group of the details, open. */
const details = (group: RegExp = /^Tags/) => tap(group);
/** Opens or folds a group of the details. */
const fold = (group: RegExp) => press(group);

describe('a new tracker', () => {
  it('needs only a name, and has the defaults', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    next();
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
    type('Name', '  ');
    next();
    expect(screen.getByLabelText('Name')).toBeInTheDocument();
    named('Bed sheets');
    next();
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(
      {
        name: 'Bed sheets',
        scheduleType: 'relative',
        schedule: { every: 1, unit: 'week' },
        primaryTagId: null,
        leadDays: null,
        escalation: 'standard',
        priority: 'normal',
        durationMinutes: null,
        energy: null,
      },
      TODAY,
      [],
    );
    expect(onDone).toHaveBeenCalledWith('new-id');
  });

  it('says whether doing it late moves the next one', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Bed sheets');
    const schedule = screen.getByRole('group', { name: 'Schedule' });
    expect(schedule).toHaveTextContent('doing it late moves the next one');
    choose('Fixed calendar');
    expect(schedule).toHaveTextContent('doing it late does not move the next one');
  });

  it('counts every so many days, weeks or months after it is done', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Filter');
    // The common intervals are a tap each, and Other any number of days, weeks or months.
    expect(screen.getByRole('radio', { name: 'Every week' })).toBeChecked();
    choose('Every 3 months');
    expect(screen.queryByLabelText('Every')).not.toBeInTheDocument();
    choose('Other interval');
    expect(screen.getByLabelText('Every')).toHaveValue(3);
    fireEvent.click(screen.getByRole('button', { name: 'More months' }));
    choose('Days');
    expect(screen.getByRole('button', { name: 'Fewer days' })).toBeInTheDocument();
    type('Every', '10');
    next();
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(
      expect.objectContaining({ scheduleType: 'relative', schedule: { every: 10, unit: 'day' } }),
      TODAY,
      [],
    );
  });

  it('follows weekdays on a calendar, starting from today’s', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Bins');
    choose('Fixed calendar');
    // December 2, 2026 is a Wednesday.
    expect(screen.getByRole('checkbox', { name: 'Wednesday' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Wednesday' })).toBeDisabled();
    toggle('Monday');
    toggle('Wednesday');
    expect(screen.getByText(/^Next on/)).toHaveTextContent('Next on Monday, December 7, 2026');
    next();
    choose('Unknown / Never');
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(
      expect.objectContaining({
        scheduleType: 'fixed_calendar',
        schedule: {
          frequency: 'weekly',
          interval: 1,
          anchor: TODAY,
          startsOn: TODAY,
          earlyDays: null,
          lateDays: null,
          weekdays: [1],
        },
      }),
      null,
      [],
    );
  });

  it('follows days of the month, or a weekday of it', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Rent');
    choose('Fixed calendar');
    choose('Monthly');
    toggle('1st');
    toggle('2nd');
    next();
    // Back keeps what was chosen.
    tap('Back');
    expect(screen.getByRole('checkbox', { name: '1st' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: '2nd' })).not.toBeChecked();
    next();
    create();
    expect(mocks.createTracker).toHaveBeenLastCalledWith(
      expect.objectContaining({ schedule: expect.objectContaining({ monthDays: [1] }) }),
      TODAY,
      [],
    );
    cleanup();
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Rent');
    choose('Fixed calendar');
    choose('Monthly');
    choose('A weekday');
    choose('Last');
    choose('Friday');
    next();
    create();
    expect(mocks.createTracker).toHaveBeenLastCalledWith(
      expect.objectContaining({
        schedule: expect.objectContaining({ weekdayOfMonth: { ordinal: -1, weekday: 5 } }),
      }),
      TODAY,
      [],
    );
  });

  it('follows a date every year', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Smoke alarms');
    choose('Fixed calendar');
    choose('Yearly');
    choose('February');
    expect(within(screen.getByRole('group', { name: 'Day' })).getAllByRole('radio')).toHaveLength(
      29,
    );
    choose('29th');
    next();
    create();
    expect(mocks.createTracker).toHaveBeenLastCalledWith(
      expect.objectContaining({
        schedule: expect.objectContaining({ frequency: 'yearly', anchor: '2028-02-29' }),
      }),
      TODAY,
      [],
    );
  });

  it('was last done on a past date it picks', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Gutters');
    next();
    choose('Pick a past date');
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    fireEvent.click(screen.getByRole('button', { name: /November 20, 2026/ }));
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(expect.anything(), '2026-11-20', []);
  });

  it('distinguishes same-named child tags and shows their root appearance', () => {
    const child = makeTag('filter', 'Filter', KITCHEN.id);
    mocks.tags = [
      KITCHEN,
      child,
      makeTag('garage', 'Garage', null, { color: 'blue', icon: 'car' }),
      makeTag('oil-filter', 'Filter', 'garage'),
    ];
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Change filter');
    next();
    details();
    const checkbox = screen.getByRole('checkbox', { name: 'Kitchen / Filter' });
    expect(
      checkbox.closest('label')?.querySelector('[data-color="green"] svg'),
    ).toBeInTheDocument();
    // A swatch picks its tag and opens its branch for a more specific one.
    pick('Blue: Garage');
    pick('Garage / Filter');
    toggle('Kitchen / Filter');
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(
      expect.objectContaining({ primaryTagId: 'oil-filter' }),
      TODAY,
      ['filter'],
    );
  });

  it('has a primary tag, tags, a duration and an energy', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Fridge');
    next();
    details();
    pick('Green: Kitchen');
    toggle('Quick');
    fold(/^Duration & energy/);
    // One group is open at a time.
    expect(screen.queryByRole('checkbox', { name: 'Quick' })).not.toBeInTheDocument();
    choose('15 min');
    choose('Low');
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(
      expect.objectContaining({ primaryTagId: 'primary-1', durationMinutes: 15, energy: 'low' }),
      TODAY,
      ['tag-1'],
    );
  });

  it('makes a primary tag and a tag in place, and chooses them', () => {
    const { rerender } = render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Oil change');
    next();
    details();
    const [primaryNew, secondaryNew] = screen.getAllByRole('button', { name: 'New tag' });
    fireEvent.click(primaryNew!);
    // By label and text: a role lookup works out the name of every icon's button in the sheet, which
    // made this the test that a busy machine stretched past its time limit.
    const sheet = screen.getByRole('dialog', { name: 'New tag' });
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Car' } });
    fireEvent.click(within(sheet).getByLabelText('Car', { selector: 'button' }));
    // Saving the tag does not send the tracker's form around it.
    fireEvent.click(within(sheet).getByText('Save tag', { selector: 'button' }));
    // The first color no top-level tag holds.
    expect(mocks.createTag).toHaveBeenCalledWith('Car', {
      name: 'Car',
      parentId: null,
      color: 'red',
      icon: 'car',
    });
    expect(mocks.createTracker).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog', { name: 'New tag' })).not.toBeInTheDocument();

    fireEvent.click(secondaryNew!);
    const second = screen.getByRole('dialog', { name: 'New tag' });
    fireEvent.change(within(second).getByLabelText('Name'), { target: { value: 'Outdoor' } });
    fireEvent.click(within(second).getByText('Save tag', { selector: 'button' }));
    expect(mocks.createTag).toHaveBeenLastCalledWith(
      'Outdoor',
      expect.objectContaining({ parentId: null, color: null }),
    );

    mocks.tags = [
      KITCHEN,
      QUICK,
      makeTag('primary-new', 'Car', null, { color: 'red', icon: 'car' }),
      makeTag('tag-new', 'Outdoor'),
    ];
    rerender(<TrackerForm today={TODAY} onDone={onDone} />);
    expect(screen.getByRole('button', { name: 'Red: Car' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('checkbox', { name: 'Outdoor' })).toBeChecked();
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(
      expect.objectContaining({ primaryTagId: 'primary-new' }),
      TODAY,
      ['tag-new'],
    );
  });

  it('closes a tag being made on Cancel, and keeps the form', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Fridge');
    next();
    details();
    fireEvent.click(screen.getAllByRole('button', { name: 'New tag' })[0]!);
    const sheet = screen.getByRole('dialog', { name: 'New tag' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog', { name: 'New tag' })).not.toBeInTheDocument();
    expect(mocks.createTag).not.toHaveBeenCalled();
    expect(screen.getByRole('region', { name: 'Tags' })).toBeInTheDocument();
  });

  it('keeps timing and severity in a closed panel until it is opened', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Rent');
    next();
    details();
    const panel = screen.getByRole('button', { name: /^Timing & Severity/, expanded: false });
    expect(panel).toHaveTextContent('Defaults');
    expect(screen.queryByRole('group', { name: 'Escalation' })).not.toBeInTheDocument();
    fireEvent.click(panel);
    // Its explainer stands in for the fields behind a toggle.
    press('What these mean');
    expect(screen.getByText(/moves to Coming Up/)).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Escalation' })).not.toBeInTheDocument();
    press('What these mean');
    expect(screen.queryByRole('group', { name: 'Early window' })).not.toBeInTheDocument();
    choose('Custom lead time');
    type('Lead time in days', '14');
    choose('Steep');
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Priority' })).getByRole('radio', { name: 'High' }),
    );
    expect(panel).toHaveTextContent('Lead 14d · Steep · High priority');
    // Windows are for a calendar, which is a step back.
    tap('Back');
    tap('Back');
    choose('Fixed calendar');
    next();
    expect(screen.getByRole('button', { name: /^Timing & Severity/ })).toHaveTextContent(
      'Lead 14d · Steep · High priority',
    );
    details(/^Timing & Severity/);
    // The panel is as it was left.
    choose('Custom late window');
    type('Late window in days', '0');
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(
      expect.objectContaining({
        leadDays: 14,
        escalation: 'steep',
        priority: 'high',
        schedule: expect.objectContaining({ earlyDays: null, lateDays: 0 }),
      }),
      TODAY,
      [],
    );
  });
});

describe('the steps of a new tracker', () => {
  it('asks one thing at a time, naming the step, and goes back to a step it can show again', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} onCancel={vi.fn()} />);
    expect(
      screen.getByRole('heading', { name: 'Step 1 of 3: What needs doing?' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Schedule' })).not.toBeInTheDocument();
    named('Bed sheets');
    const often = screen.getByRole('heading', { name: 'Step 2 of 3: How often?' });
    expect(often).toHaveFocus();
    // The tracker it makes is shown as its card will be.
    expect(screen.getByRole('region', { name: 'Preview' })).toHaveTextContent('Bed sheets');
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
    next();
    expect(screen.getByRole('heading', { name: /When did you last do it/ })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    details();
    expect(screen.getByRole('heading', { name: 'Optional: Details' })).toHaveFocus();
    expect(screen.getByRole('region', { name: 'Tags' })).toBeInTheDocument();
    // Back from the details is the last step it needs.
    tap('Back');
    expect(screen.getByRole('heading', { name: /When did you last do it/ })).toBeInTheDocument();
    tap('Back');
    tap('Back');
    expect(screen.getByLabelText('Name')).toHaveValue('Bed sheets');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });

  it('creates once however often it is pressed, and not from a step it was never shown', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Bed sheets');
    // A double tap on Next: the second lands on Create before Last Done was seen.
    press('Next');
    expect(screen.getByRole('button', { name: 'Create tracker' })).toBeDisabled();
    press('Create tracker');
    expect(mocks.createTracker).not.toHaveBeenCalled();
    act(() => vi.runOnlyPendingTimers());
    press('Create tracker');
    press('Create tracker');
    expect(mocks.createTracker).toHaveBeenCalledOnce();
  });

  it('goes back to the details when one there is wrong', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Filter');
    next();
    details(/^Duration & energy/);
    choose('Other');
    type('Duration in minutes', '0');
    tap('Back');
    create();
    expect(mocks.createTracker).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Duration in minutes')).toBeInTheDocument();
  });
});

describe('the new tracker form’s keys and surroundings', () => {
  it('goes back a step on Escape, and leaves from the first', () => {
    const onCancel = vi.fn();
    render(<TrackerForm today={TODAY} onDone={onDone} onCancel={onCancel} />);
    named('Bed sheets');
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.getByLabelText('Name')).toHaveValue('Bed sheets');
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Escape' });
    expect(onCancel).toHaveBeenCalledOnce();
  });

  it('leaves Escape to a sheet open over it', () => {
    const onCancel = vi.fn();
    render(<TrackerForm today={TODAY} onDone={onDone} onCancel={onCancel} />);
    named('Fridge');
    next();
    details();
    fireEvent.click(screen.getAllByRole('button', { name: 'New tag' })[0]!);
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(screen.getByRole('heading', { name: 'Optional: Details' })).toBeInTheDocument();
  });

  it('creates from any step with Ctrl or Cmd+Enter, with the defaults for the rest', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    type('Name', 'Bed sheets');
    fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Enter', ctrlKey: true });
    expect(mocks.createTracker).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Bed sheets', schedule: { every: 1, unit: 'week' } }),
      TODAY,
      [],
    );
  });

  it('gives its way back and on to the dock, and takes them back when it goes', () => {
    const onCancel = vi.fn();
    const { unmount } = render(
      <TrackerForm today={TODAY} onDone={onDone} onCancel={onCancel} actions="dock" />,
    );
    expect(screen.queryByRole('button', { name: /Next/ })).not.toBeInTheDocument();
    expect(trackerFormDock.get()).toMatchObject({ step: 0, first: true, creates: false });
    act(() => trackerFormDock.get()!.back());
    expect(onCancel).toHaveBeenCalledOnce();
    type('Name', 'Bed sheets');
    // Enter moves on from a field without a button in the form to press.
    fireEvent.submit(screen.getByRole('form', { name: 'New tracker' }));
    expect(trackerFormDock.get()).toMatchObject({ step: 1, first: false });
    act(() => trackerFormDock.get()!.back());
    expect(trackerFormDock.get()).toMatchObject({ step: 0 });
    unmount();
    expect(trackerFormDock.get()).toBeNull();
  });

  it('carries on from where a form was left, and reports where it is', () => {
    const latest = { current: null as import('./TrackerForm').FormSnapshot | null };
    const { unmount } = render(<TrackerForm today={TODAY} onDone={onDone} latest={latest} />);
    expect(latest.current).toBeNull();
    named('Gutters');
    choose('Every month');
    expect(latest.current).toMatchObject({ step: 1, draft: { name: 'Gutters' } });
    const left = latest.current!;
    unmount();
    render(<TrackerForm today={TODAY} onDone={onDone} initial={left} latest={latest} />);
    expect(screen.getByRole('heading', { name: /How often/ })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Every month' })).toBeChecked();
    next();
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Gutters', schedule: { every: 1, unit: 'month' } }),
      TODAY,
      [],
    );
    expect(latest.current).toBeNull();
  });

  it('makes a tracker with no schedule, with nothing to time and no meter in its preview', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Dish sponge');
    const preview = screen.getByRole('region', { name: 'Preview' });
    expect(preview.querySelector('[data-meter]')).not.toBeNull();
    choose('No schedule');
    const schedule = screen.getByRole('group', { name: 'Schedule' });
    expect(schedule).toHaveTextContent('Just log when it’s done, with no due date.');
    // No interval to pick.
    expect(screen.queryByRole('radio', { name: 'Every week' })).toBeNull();
    expect(preview.querySelector('[data-meter]')).toBeNull();
    expect(preview).toHaveTextContent('Done today');
    expect(preview).toHaveTextContent('No schedule · Last Dec 2');
    next();
    expect(screen.queryByRole('button', { name: /^Timing & Severity/ })).toBeNull();
    choose('Unknown / Never');
    expect(screen.getByText('It starts with nothing logged.')).toBeInTheDocument();
    expect(screen.queryByText(/Needs Bounce/)).toBeNull();
    expect(preview).toHaveTextContent('Not logged yet');
    details(/^Tags/);
    expect(screen.queryByRole('button', { name: /^Timing & Severity/ })).toBeNull();
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Dish sponge',
        scheduleType: 'none',
        schedule: {},
        leadDays: null,
        escalation: 'standard',
        priority: 'normal',
      }),
      null,
      [],
    );
  });

  it('makes a usage counter, its count picked or typed, its lead in uses', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Razor blade');
    const preview = screen.getByRole('region', { name: 'Preview' });
    choose('Usage counter');
    expect(screen.queryByRole('radio', { name: 'Every week' })).toBeNull();
    choose('Every 5 uses');
    expect(preview.querySelector('[data-meter]')).not.toBeNull();
    expect(preview).toHaveTextContent('5 uses left');
    expect(preview).toHaveTextContent('0 / 5 uses');
    choose('Other count');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Uses' }), {
      target: { value: '7' },
    });
    expect(preview).toHaveTextContent('7 uses left');
    next();
    expect(screen.getByRole('group', { name: 'Last bounced' })).toBeInTheDocument();
    details(/^Timing & Severity/);
    expect(screen.getByRole('group', { name: 'Lead' })).toBeInTheDocument();
    choose('Custom lead');
    fireEvent.change(screen.getByRole('spinbutton', { name: 'Lead in uses' }), {
      target: { value: '2' },
    });
    create();
    // Its lead in uses is its schedule's, and its lead in days stays the default.
    expect(mocks.createTracker).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Razor blade',
        scheduleType: 'usage',
        schedule: { every: 7, lead: 2 },
        leadDays: null,
      }),
      expect.anything(),
      [],
    );
  });

  it('wears its primary tag’s color, and its preview says when it is next due', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Fridge');
    const preview = screen.getByRole('region', { name: 'Preview' });
    expect(preview).toHaveTextContent('In 7d');
    choose('Every 2 weeks');
    expect(preview).toHaveTextContent('In 14d');
    next();
    choose('Unknown / Never');
    expect(preview).toHaveTextContent('Not logged yet');
    details();
    pick('Green: Kitchen');
    expect(preview).toHaveAttribute('data-color', 'green');
    expect(screen.getByRole('form', { name: 'New tracker' })).toHaveClass('chosen-tint');
  });
});

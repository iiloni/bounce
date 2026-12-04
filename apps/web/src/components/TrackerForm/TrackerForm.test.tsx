import {
  type FixedCalendarSchedule,
  occurrenceAfter,
  type Tag,
  type Tracker,
} from '@bounce/shared';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeTag } from '@/test/tags';
import { TrackerForm } from './TrackerForm';

// Steps change at once: jsdom runs no exit animation for AnimatePresence to wait on.
vi.mock('motion/react', async (original) => ({
  ...(await original<typeof import('motion/react')>()),
  AnimatePresence: ({ children }: { children: ReactNode }) => children,
}));

const mocks = vi.hoisted(() => ({
  createTracker: vi.fn(() => 'new-id'),
  editTracker: vi.fn(() => true),
  createTag: vi.fn((name: string) => (name === 'Car' ? 'primary-new' : 'tag-new')),
  tags: [] as Tag[],
}));
vi.mock('@/lib/trackers', () => ({
  createTracker: mocks.createTracker,
  editTracker: mocks.editTracker,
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
const details = () => tap(/^Add details/);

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
    type('Every', '3');
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'month' } });
    next();
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(
      expect.objectContaining({ scheduleType: 'relative', schedule: { every: 3, unit: 'month' } }),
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
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'monthly' } });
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
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'monthly' } });
    choose('A weekday');
    fireEvent.change(screen.getByLabelText('Which one'), { target: { value: '-1' } });
    fireEvent.change(screen.getByLabelText('Weekday'), { target: { value: '5' } });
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
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'yearly' } });
    fireEvent.change(screen.getByLabelText('Month'), { target: { value: '2' } });
    expect(within(screen.getByLabelText('Day')).getAllByRole('option')).toHaveLength(29);
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '29' } });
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
    const sheet = screen.getByRole('dialog', { name: 'New tag' });
    fireEvent.change(within(sheet).getByLabelText('Name'), { target: { value: 'Car' } });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Car' }));
    // Saving the tag does not send the tracker's form around it.
    fireEvent.click(within(sheet).getByRole('button', { name: 'Save tag' }));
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
    fireEvent.click(within(second).getByRole('button', { name: 'Save tag' }));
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
    expect(screen.getByRole('region', { name: 'Organize' })).toBeInTheDocument();
  });

  it('keeps timing and severity in a closed panel until it is opened', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    named('Rent');
    next();
    details();
    const panel = screen.getByRole('button', { name: /Timing & Severity/ });
    expect(panel).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('group', { name: 'Escalation' })).not.toBeInTheDocument();
    fireEvent.click(panel);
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
    details();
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
    expect(screen.getByText('Bed sheets')).toBeInTheDocument();
    expect(screen.queryByLabelText('Name')).not.toBeInTheDocument();
    next();
    expect(screen.getByRole('heading', { name: /When did you last do it/ })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
    details();
    expect(screen.getByRole('heading', { name: 'Optional: Details' })).toHaveFocus();
    expect(screen.getByRole('region', { name: 'Organize' })).toBeInTheDocument();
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
    details();
    choose('Other');
    type('Duration in minutes', '0');
    tap('Back');
    create();
    expect(mocks.createTracker).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Duration in minutes')).toBeInTheDocument();
  });
});

describe('an edit', () => {
  const rent = {
    id: 'tracker-1',
    name: 'Rent',
    notes: null,
    primaryTagId: 'primary-1',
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

  it('starts from the tracker, asks nothing of Last Done, and saves what it holds', () => {
    render(
      <TrackerForm
        tracker={rent}
        tagIds={['tag-1']}
        today={TODAY}
        onDone={onDone}
        onCancel={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('Name')).toHaveValue('Rent');
    for (const card of ['Basics', 'Organize', 'Effort']) {
      expect(screen.getByRole('region', { name: card })).toBeInTheDocument();
    }
    expect(screen.queryByRole('group', { name: 'Last done' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Green: Kitchen' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('checkbox', { name: 'Quick' })).toBeChecked();
    expect(screen.getByRole('button', { name: /Timing & Severity/ })).toHaveTextContent(
      'Steep · High priority · Windows set',
    );
    type('Name', 'Rent and bills');
    toggle('Quick');
    tap('Save');
    // Only what the form changed, so what another device changed meanwhile stays.
    expect(mocks.editTracker).toHaveBeenCalledWith('tracker-1', {
      changes: { name: 'Rent and bills' },
      schedule: undefined,
      tags: { added: [], removed: ['tag-1'] },
    });
    expect(onDone).toHaveBeenCalledWith('tracker-1');
    // A second press while the page leaves saves nothing more.
    tap('Save');
    expect(mocks.editTracker).toHaveBeenCalledOnce();
  });

  it('opens Timing & Severity to show a wrong value there that kept it from saving', () => {
    render(<TrackerForm tracker={rent} today={TODAY} onDone={onDone} onCancel={vi.fn()} />);
    const panel = screen.getByRole('button', { name: /Timing & Severity/ });
    fireEvent.click(panel);
    type('Late window in days', '1000');
    fireEvent.click(panel);
    expect(screen.queryByLabelText('Late window in days')).not.toBeInTheDocument();
    tap('Save');
    expect(mocks.editTracker).not.toHaveBeenCalled();
    expect(panel).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByLabelText('Late window in days')).toBeInvalid();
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
    render(<TrackerForm tracker={fortnightly} today={TODAY} onDone={onDone} onCancel={vi.fn()} />);
    expect(screen.getByText(/^Next on/).querySelector('time')).toHaveAttribute('dateTime', kept);
  });

  it('leaves on Cancel without saving', () => {
    const onCancel = vi.fn();
    render(<TrackerForm tracker={rent} today={TODAY} onDone={onDone} onCancel={onCancel} />);
    tap('Cancel');
    expect(onCancel).toHaveBeenCalledOnce();
    expect(mocks.editTracker).not.toHaveBeenCalled();
  });
});

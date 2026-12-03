import type { Tracker } from '@bounce/shared';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TrackerForm } from './TrackerForm';

const mocks = vi.hoisted(() => ({
  createTracker: vi.fn(() => 'new-id'),
  editTracker: vi.fn(() => true),
  createCategory: vi.fn(() => 'category-new'),
  createTag: vi.fn(() => 'tag-new'),
  categories: [] as object[],
  tags: [] as object[],
}));
vi.mock('@/lib/trackers', () => ({
  createTracker: mocks.createTracker,
  editTracker: mocks.editTracker,
}));
vi.mock('@/lib/categories', () => ({ createCategory: mocks.createCategory }));
vi.mock('@/lib/collections', () => ({
  useCategories: () => ({ categories: mocks.categories, isLoading: false }),
}));
vi.mock('@/lib/tags', () => ({
  useTags: () => ({ tags: mocks.tags, isLoading: false }),
  createTag: mocks.createTag,
}));

const TODAY = '2026-12-02';
const KITCHEN = {
  id: 'category-1',
  name: 'Kitchen',
  icon: 'utensils',
  color: 'green',
  position: 'a0',
  createdAt: '',
  updatedAt: '',
};
const QUICK = { id: 'tag-1', name: 'Quick', createdAt: '', updatedAt: '' };

beforeEach(() => {
  vi.clearAllMocks();
  mocks.categories = [KITCHEN];
  mocks.tags = [QUICK];
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

const onDone = vi.fn();
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const choose = (name: string) => fireEvent.click(screen.getByRole('radio', { name }));
const toggle = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
const tap = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const create = () => tap('Create tracker');

describe('a new tracker', () => {
  it('needs only a name, and has the defaults', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    create();
    expect(mocks.createTracker).not.toHaveBeenCalled();
    type('Name', '  ');
    create();
    expect(mocks.createTracker).not.toHaveBeenCalled();
    type('Name', 'Bed sheets');
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(
      {
        name: 'Bed sheets',
        scheduleType: 'relative',
        schedule: { every: 1, unit: 'week' },
        categoryId: null,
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
    const schedule = screen.getByRole('group', { name: 'Schedule' });
    expect(schedule).toHaveTextContent('doing it late moves the next one');
    choose('Fixed calendar');
    expect(schedule).toHaveTextContent('doing it late does not move the next one');
  });

  it('counts every so many days, weeks or months after it is done', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    type('Name', 'Filter');
    type('Every', '3');
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'month' } });
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(
      expect.objectContaining({ scheduleType: 'relative', schedule: { every: 3, unit: 'month' } }),
      TODAY,
      [],
    );
  });

  it('follows weekdays on a calendar, starting from today’s', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    type('Name', 'Bins');
    choose('Fixed calendar');
    // December 2, 2026 is a Wednesday.
    expect(screen.getByRole('checkbox', { name: 'Wednesday' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Wednesday' })).toBeDisabled();
    toggle('Monday');
    toggle('Wednesday');
    expect(screen.getByText(/^Next on/)).toHaveTextContent('Next on Monday, December 7, 2026');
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
    type('Name', 'Rent');
    choose('Fixed calendar');
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'monthly' } });
    toggle('1st');
    toggle('2nd');
    create();
    expect(mocks.createTracker).toHaveBeenLastCalledWith(
      expect.objectContaining({ schedule: expect.objectContaining({ monthDays: [1] }) }),
      TODAY,
      [],
    );
    choose('A weekday');
    fireEvent.change(screen.getByLabelText('Which one'), { target: { value: '-1' } });
    fireEvent.change(screen.getByLabelText('Weekday'), { target: { value: '5' } });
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
    type('Name', 'Smoke alarms');
    choose('Fixed calendar');
    fireEvent.change(screen.getByLabelText('Period'), { target: { value: 'yearly' } });
    fireEvent.change(screen.getByLabelText('Month'), { target: { value: '2' } });
    expect(within(screen.getByLabelText('Day')).getAllByRole('option')).toHaveLength(29);
    fireEvent.change(screen.getByLabelText('Day'), { target: { value: '29' } });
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
    type('Name', 'Gutters');
    choose('Pick a past date');
    expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
    fireEvent.click(screen.getByRole('button', { name: /November 20, 2026/ }));
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(expect.anything(), '2026-11-20', []);
  });

  it('has a category, tags, a duration and an energy', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    type('Name', 'Fridge');
    choose('Kitchen');
    toggle('Quick');
    choose('15 min');
    choose('Low');
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(
      expect.objectContaining({ categoryId: 'category-1', durationMinutes: 15, energy: 'low' }),
      TODAY,
      ['tag-1'],
    );
  });

  it('makes a category and a tag in place, and chooses them', () => {
    const { rerender } = render(<TrackerForm today={TODAY} onDone={onDone} />);
    type('Name', 'Oil change');
    tap('New category');
    type('Category name', 'Car');
    choose('Blue');
    choose('Car');
    // Enter adds the category rather than sending the tracker's form.
    fireEvent.keyDown(screen.getByLabelText('Category name'), { key: 'Enter' });
    expect(mocks.createCategory).toHaveBeenCalledWith('Car', { color: 'blue', icon: 'car' });
    expect(mocks.createTracker).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'New category' })).toHaveFocus();

    tap('New tag');
    type('Tag name', 'Outdoor');
    tap('Add tag');
    expect(mocks.createTag).toHaveBeenCalledWith('Outdoor');

    mocks.categories = [KITCHEN, { ...KITCHEN, id: 'category-new', name: 'Car' }];
    mocks.tags = [QUICK, { ...QUICK, id: 'tag-new', name: 'Outdoor' }];
    rerender(<TrackerForm today={TODAY} onDone={onDone} />);
    expect(screen.getByRole('radio', { name: 'Car' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Outdoor' })).toBeChecked();
    create();
    expect(mocks.createTracker).toHaveBeenCalledWith(
      expect.objectContaining({ categoryId: 'category-new' }),
      TODAY,
      ['tag-new'],
    );
  });

  it('closes a category being made on Escape, and keeps the form', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    tap('New category');
    fireEvent.keyDown(screen.getByLabelText('Category name'), { key: 'Escape' });
    expect(screen.queryByLabelText('Category name')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New category' })).toHaveFocus();
  });

  it('keeps timing and severity in a closed panel until it is opened', () => {
    render(<TrackerForm today={TODAY} onDone={onDone} />);
    type('Name', 'Rent');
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
    choose('Fixed calendar');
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

describe('an edit', () => {
  const rent = {
    id: 'tracker-1',
    name: 'Rent',
    notes: null,
    categoryId: 'category-1',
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
    expect(screen.queryByRole('group', { name: 'Last done' })).not.toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Kitchen' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Quick' })).toBeChecked();
    expect(screen.getByRole('button', { name: /Timing & Severity/ })).toHaveTextContent(
      'Steep · High priority · Windows set',
    );
    type('Name', 'Rent and bills');
    tap('Save');
    expect(mocks.editTracker).toHaveBeenCalledWith('tracker-1', {
      changes: expect.objectContaining({ name: 'Rent and bills', escalation: 'steep' }),
      schedule: { scheduleType: 'fixed_calendar', schedule: rent.schedule },
      tagIds: ['tag-1'],
    });
    expect(onDone).toHaveBeenCalledWith('tracker-1');
  });

  it('leaves on Cancel or Escape without saving', () => {
    const onCancel = vi.fn();
    render(<TrackerForm tracker={rent} today={TODAY} onDone={onDone} onCancel={onCancel} />);
    fireEvent.keyDown(screen.getByLabelText('Name'), { key: 'Escape' });
    tap('Cancel');
    expect(onCancel).toHaveBeenCalledTimes(2);
    expect(mocks.editTracker).not.toHaveBeenCalled();
  });
});

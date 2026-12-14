import { fireEvent, render, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { completion, use } from '@/test/trackers';
import { CompletionHistory, HISTORY_PAGE, targetText } from './CompletionHistory';

const TODAY = '2026-12-03';

vi.mock('@/lib/clock', () => ({ formatTime: () => '8:15 AM' }));

function show(completions: Parameters<typeof CompletionHistory>[0]['completions']) {
  const onEdit = vi.fn();
  const onLogPast = vi.fn();
  render(
    <CompletionHistory
      completions={completions}
      today={TODAY}
      dueOn="2026-12-10"
      onEdit={onEdit}
      onLogPast={onLogPast}
    />,
  );
  return { onEdit, onLogPast };
}

it('lists each entry newest first, with its target and drift in plain words', () => {
  show([
    completion('t', '2026-11-01', null, { initial: true }),
    completion('t', '2026-11-18', '2026-11-15', { timeKnown: false, note: 'New filter' }),
    completion('t', '2026-12-01', '2026-12-01'),
  ]);
  const entries = within(screen.getByRole('list', { name: 'Entries' })).getAllByRole('button');
  expect(entries.map((entry) => entry.textContent)).toEqual([
    'Dec 18:15 AMDue Dec 1 · On due date',
    'Nov 18Due Nov 15 · 3 days after dueNew filter',
    'Nov 18:15 AMLast done, entered with the tracker',
  ]);
});

it('describes early, late and outside-window entries without judging them', () => {
  const row = (on: string, dueOn: string | null, outsideWindow = false) =>
    completion('t', on, dueOn, { outsideWindow });
  expect(targetText(row('2026-11-28', '2026-11-30'), false, TODAY)).toBe(
    'Due Nov 30 · 2 days before due',
  );
  expect(targetText(row('2026-12-02', '2026-12-01'), false, TODAY)).toBe(
    'Due Dec 1 · 1 day after due',
  );
  expect(targetText(row('2026-11-20', null, true), false, TODAY)).toBe('Outside the window');
  expect(targetText(row('2026-12-01', '2026-12-01'), true, TODAY)).toBe(
    'Due Dec 1 · On due date · Also logged that day',
  );
  expect(targetText(row('2026-12-01', null), false, TODAY)).toBe('');
});

it('opens an entry, from the log or its day on the calendar, and logs a past date', () => {
  const entry = completion('t', '2026-12-01', '2026-12-01');
  const { onEdit, onLogPast } = show([entry]);
  fireEvent.click(screen.getByRole('button', { name: 'Entry for Tuesday, December 1, 2026' }));
  expect(onEdit).toHaveBeenLastCalledWith(entry.id);
  onEdit.mockClear();
  fireEvent.click(screen.getByRole('button', { name: /^Tuesday, December 1, 2026, done/ }));
  expect(onEdit).toHaveBeenLastCalledWith(entry.id);
  fireEvent.click(screen.getByRole('button', { name: 'Log past date' }));
  expect(onLogPast).toHaveBeenCalled();
});

it('shows the month with the days done and the due date, back to earlier months', () => {
  show([completion('t', '2026-12-01', null), completion('t', '2026-11-12', null)]);
  expect(screen.getByText('December 2026')).toBeInTheDocument();
  expect(screen.getByText('Thursday, December 10, 2026, due')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Next month' })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Previous month' }));
  expect(screen.getByText('November 2026')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: /^Thursday, November 12, 2026, done/ })).toBeVisible();
});

it('keeps a long history short until all of it is asked for', () => {
  const many = Array.from({ length: HISTORY_PAGE + 3 }, (_, index) =>
    completion('t', `2026-10-${String(index + 1).padStart(2, '0')}`),
  );
  show(many);
  const list = screen.getByRole('list', { name: 'Entries' });
  expect(within(list).getAllByRole('listitem')).toHaveLength(HISTORY_PAGE);
  fireEvent.click(screen.getByRole('button', { name: `Show all ${HISTORY_PAGE + 3}` }));
  expect(within(list).getAllByRole('listitem')).toHaveLength(HISTORY_PAGE + 3);
});

it('says so when nothing is logged', () => {
  show([]);
  expect(screen.getByText('Nothing logged yet.')).toBeInTheDocument();
});

it('says which entries of a usage counter were uses and which bounced it', () => {
  render(
    <CompletionHistory
      completions={[
        completion('t', '2026-11-20', null, { initial: true }),
        use('t', '2026-11-25', { completedAt: '2026-11-25T07:00:00.000Z' }),
        completion('t', '2026-11-25', null, { completedAt: '2026-11-25T08:00:00.000Z' }),
        use('t', '2026-12-01'),
      ]}
      today={TODAY}
      dueOn={null}
      counted
      onEdit={vi.fn()}
    />,
  );
  const entries = within(screen.getByRole('list', { name: 'Entries' })).getAllByRole('button');
  expect(entries.map((entry) => entry.textContent)).toEqual([
    'Dec 18:15 AMUse',
    'Nov 258:15 AMBounced, the count started again',
    'Nov 258:15 AMUse',
    'Nov 208:15 AMLast bounced, entered with the tracker',
  ]);
});

it('keeps what an entry from a dated schedule was for, after a switch to counting', () => {
  const dated = completion('t', '2026-12-02', '2026-11-30');
  expect(targetText(dated, false, TODAY, true)).toBe('Due Nov 30 · 2 days after due');
  expect(targetText(completion('t', '2026-12-02', null), false, TODAY, true)).toBe(
    'Bounced, the count started again',
  );
});

it('says a use is a use on any tracker', () => {
  expect(targetText(use('t', '2026-12-01'), false, TODAY)).toBe('Use');
});

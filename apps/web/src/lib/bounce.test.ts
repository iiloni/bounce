import { beforeEach, expect, it, vi } from 'vitest';
import { bounce } from './bounce';

const mocks = vi.hoisted(() => ({
  complete: vi.fn(),
  outcomeOf: vi.fn(),
  removeCompletion: vi.fn(),
  toast: vi.fn(),
  success: vi.fn(),
  toggle: vi.fn(),
}));
vi.mock('./completions', () => ({
  complete: mocks.complete,
  outcomeOf: mocks.outcomeOf,
  removeCompletion: mocks.removeCompletion,
  homeZone: () => 'UTC',
}));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('./haptics', () => ({ haptics: { success: mocks.success, toggle: mocks.toggle } }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-30T12:00:00.000Z'));
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.complete.mockReturnValue('completion-1');
});

const options = () => mocks.toast.mock.lastCall?.[1];

it('logs at once, and offers Undo and a note', () => {
  mocks.outcomeOf.mockReturnValue({ kind: 'satisfies', nextDueOn: '2027-01-13' });
  const onAddNote = vi.fn();
  expect(bounce({ id: 'sheets', name: 'Bed sheets' }, { onAddNote })).toBe('completion-1');
  expect(mocks.complete).toHaveBeenCalledWith('sheets');
  expect(mocks.success).toHaveBeenCalled();
  expect(mocks.toast.mock.lastCall?.[0]).toBe('Bounced Bed sheets');
  options().action.onClick();
  expect(mocks.removeCompletion).toHaveBeenCalledWith('completion-1');
  options().cancel.onClick({ currentTarget: document.createElement('button') });
  expect(onAddNote).toHaveBeenCalledWith('completion-1');
});

it('says which date is still due when a tap satisfies nothing', () => {
  mocks.outcomeOf.mockReturnValue({ kind: 'satisfiesNothing', nextDueOn: '2027-01-01' });
  bounce({ id: 'rent', name: 'Rent' }, { onAddNote: vi.fn() });
  expect(mocks.toast.mock.lastCall?.[0]).toBe('Logged Rent. Jan 1, 2027 is still due.');
  expect(mocks.success).not.toHaveBeenCalled();
});

it('takes a second tap at once for the same one, landing on a card on its way out', () => {
  mocks.outcomeOf.mockReturnValue({ kind: 'satisfies', nextDueOn: null });
  bounce({ id: 'trash', name: 'Trash' }, { onAddNote: vi.fn() });
  expect(bounce({ id: 'trash', name: 'Trash' }, { onAddNote: vi.fn() })).toBeNull();
  vi.setSystemTime(new Date('2026-12-30T12:00:02.000Z'));
  expect(bounce({ id: 'trash', name: 'Trash' }, { onAddNote: vi.fn() })).toBe('completion-1');
  expect(mocks.complete).toHaveBeenCalledTimes(2);
});

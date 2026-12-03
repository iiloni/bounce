import { beforeEach, expect, it, vi } from 'vitest';
import { bounce } from './bounce';

const mocks = vi.hoisted(() => ({
  complete: vi.fn(),
  outcomeOf: vi.fn(),
  removeCompletion: vi.fn(),
  toast: vi.fn(),
  haptic: vi.fn(),
  playSound: vi.fn(),
  soundOn: vi.fn(),
}));
vi.mock('./completions', () => ({
  complete: mocks.complete,
  outcomeOf: mocks.outcomeOf,
  removeCompletion: mocks.removeCompletion,
  homeZone: () => 'UTC',
}));
vi.mock('sonner', () => ({ toast: mocks.toast }));
vi.mock('./haptics', () => ({
  haptics: {
    bounce: () => mocks.haptic('bounce'),
    logged: () => mocks.haptic('logged'),
    undo: () => mocks.haptic('undo'),
  },
}));
vi.mock('./sound', () => ({ playSound: mocks.playSound }));
vi.mock('./userSettings', () => ({ soundOn: mocks.soundOn }));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-30T12:00:00.000Z'));
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.complete.mockReturnValue('completion-1');
  mocks.soundOn.mockReturnValue(true);
});

const options = () => mocks.toast.mock.lastCall?.[1];

it('logs at once, and offers Undo and a note', () => {
  mocks.outcomeOf.mockReturnValue({ kind: 'satisfies', nextDueOn: '2027-01-13' });
  const onAddNote = vi.fn();
  expect(bounce({ id: 'sheets', name: 'Bed sheets' }, { onAddNote })).toBe('completion-1');
  expect(mocks.complete).toHaveBeenCalledWith('sheets');
  expect(mocks.haptic.mock.calls).toEqual([['bounce']]);
  expect(mocks.playSound.mock.calls).toEqual([['bounce', true]]);
  expect(mocks.toast.mock.lastCall?.[0]).toBe('Bounced Bed sheets');
  mocks.removeCompletion.mockReturnValue({});
  options().action.onClick();
  expect(mocks.removeCompletion).toHaveBeenCalledWith('completion-1');
  expect(mocks.haptic.mock.lastCall).toEqual(['undo']);
  expect(mocks.playSound.mock.lastCall).toEqual(['undo', true]);
  options().cancel.onClick({ currentTarget: document.createElement('button') });
  expect(onAddNote).toHaveBeenCalledWith('completion-1');
});

it('says which date is still due when a tap satisfies nothing', () => {
  mocks.outcomeOf.mockReturnValue({ kind: 'satisfiesNothing', nextDueOn: '2027-01-01' });
  bounce({ id: 'rent', name: 'Rent' }, { onAddNote: vi.fn() });
  expect(mocks.toast.mock.lastCall?.[0]).toBe('Logged Rent. Jan 1, 2027 is still due.');
  // Felt and heard, but not as a Bounce: it satisfies nothing.
  expect(mocks.haptic.mock.calls).toEqual([['logged']]);
  expect(mocks.playSound.mock.calls).toEqual([['logged', true]]);
});

it('is felt but not heard while the user has sound off, as the setting stands at the tap', () => {
  mocks.outcomeOf.mockReturnValue({ kind: 'satisfies', nextDueOn: null });
  mocks.soundOn.mockReturnValue(false);
  bounce({ id: 'filter', name: 'Water filter' }, { onAddNote: vi.fn() });
  expect(mocks.haptic).toHaveBeenCalledWith('bounce');
  expect(mocks.playSound.mock.calls).toEqual([['bounce', false]]);
  mocks.removeCompletion.mockReturnValue({});
  options().action.onClick();
  expect(mocks.playSound.mock.lastCall).toEqual(['undo', false]);
});

it('is quiet for an Undo that found nothing left to undo', () => {
  mocks.outcomeOf.mockReturnValue({ kind: 'satisfies', nextDueOn: null });
  bounce({ id: 'towels', name: 'Towels' }, { onAddNote: vi.fn() });
  mocks.haptic.mockClear();
  mocks.playSound.mockClear();
  mocks.removeCompletion.mockReturnValue(null);
  options().action.onClick();
  expect(mocks.haptic).not.toHaveBeenCalled();
  expect(mocks.playSound).not.toHaveBeenCalled();
});

it('is quiet when the tracker is gone or the tap repeats one just made', () => {
  mocks.complete.mockReturnValue(null);
  expect(bounce({ id: 'gone', name: 'Gone' }, { onAddNote: vi.fn() })).toBeNull();
  expect(mocks.haptic).not.toHaveBeenCalled();
  expect(mocks.playSound).not.toHaveBeenCalled();
});

it('takes a second tap at once for the same one, landing on a card on its way out', () => {
  mocks.outcomeOf.mockReturnValue({ kind: 'satisfies', nextDueOn: null });
  bounce({ id: 'trash', name: 'Trash' }, { onAddNote: vi.fn() });
  expect(bounce({ id: 'trash', name: 'Trash' }, { onAddNote: vi.fn() })).toBeNull();
  expect(mocks.playSound).toHaveBeenCalledTimes(1);
  vi.setSystemTime(new Date('2026-12-30T12:00:02.000Z'));
  expect(bounce({ id: 'trash', name: 'Trash' }, { onAddNote: vi.fn() })).toBe('completion-1');
  expect(mocks.complete).toHaveBeenCalledTimes(2);
});

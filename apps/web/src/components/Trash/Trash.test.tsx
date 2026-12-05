import { fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { closeDetail, detailPane, showDetail } from '@/lib/splitView';
import { relativeTracker } from '@/test/trackers';
import { Trash } from './Trash';

const trackers = vi.hoisted(() => ({
  deleteTrackers: vi.fn((ids: string[]) => ids),
  restoreTrackers: vi.fn((ids: string[]) => ids),
  removeTrackers: vi.fn((ids: string[]) => ids),
  editTrackers: vi.fn(),
  undoBulkEdit: vi.fn(),
}));
const toast = vi.hoisted(() => vi.fn());
vi.mock('@/lib/trackers', () => trackers);
vi.mock('sonner', () => ({ toast }));

const deleted = { deletedAt: '2026-11-01T00:00:00.000Z' };
const gutters = relativeTracker('Gutters', 180, deleted);
const smoke = relativeTracker('Smoke alarm', 365, deleted);
const vents = relativeTracker('Vents', 90, deleted);

beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  for (const mock of Object.values(trackers)) mock.mockClear();
  toast.mockClear();
  closeDetail();
});

function show(list = [gutters, smoke, vents]) {
  const onSelectTracker = vi.fn();
  render(<Trash trackers={list} onSelectTracker={onSelectTracker} />, {
    wrapper: TooltipProvider,
  });
  fireEvent.click(screen.getByRole('button', { name: /^Deleted/ }));
  return { onSelectTracker };
}

it('lists deleted trackers behind their count, to open or restore', () => {
  const { onSelectTracker } = show();
  expect(screen.getByRole('button', { name: /^Deleted/ })).toHaveTextContent('3');
  fireEvent.click(screen.getByRole('button', { name: 'Vents' }));
  expect(onSelectTracker).toHaveBeenCalledWith(vents.id);
  fireEvent.click(screen.getByRole('button', { name: 'Restore Gutters' }));
  expect(trackers.restoreTrackers).toHaveBeenCalledWith([gutters.id]);
});

it('asks before removing for good, and Cancel removes nothing', () => {
  show();
  fireEvent.click(screen.getByRole('button', { name: 'Remove Gutters for good' }));
  const dialog = screen.getByRole('dialog', { name: 'Remove Gutters for good?' });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }));
  expect(trackers.removeTrackers).not.toHaveBeenCalled();
});

it('removes one for good once confirmed, and closes its detail', () => {
  show();
  showDetail({ key: `tracker:${smoke.id}`, title: 'Smoke alarm', content: null });
  fireEvent.click(screen.getByRole('button', { name: 'Remove Smoke alarm for good' }));
  const dialog = screen.getByRole('dialog', { name: 'Remove Smoke alarm for good?' });
  expect(dialog).toHaveTextContent('Its completion history, tags and reminders are removed');
  expect(dialog).toHaveTextContent('This cannot be undone.');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Remove for good' }));
  expect(trackers.removeTrackers).toHaveBeenCalledWith([smoke.id]);
  expect(detailPane.get()).toBeNull();
  expect(toast).toHaveBeenCalledWith('Smoke alarm removed for good.', expect.anything());
});

it('removes those chosen together once confirmed', () => {
  show();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Choose Gutters' }));
  fireEvent.click(screen.getByRole('checkbox', { name: 'Choose Vents' }));
  expect(screen.getByText('2 chosen')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Remove for good' }));
  const dialog = screen.getByRole('dialog', { name: 'Remove 2 trackers for good?' });
  expect(dialog).toHaveTextContent('Their completion history');
  fireEvent.click(within(dialog).getByRole('button', { name: 'Remove for good' }));
  expect(trackers.removeTrackers).toHaveBeenCalledWith([gutters.id, vents.id]);
});

it('chooses them all to restore together, with Undo', () => {
  show();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Choose all' }));
  fireEvent.click(screen.getByRole('button', { name: 'Restore' }));
  expect(trackers.restoreTrackers).toHaveBeenCalledWith([gutters.id, smoke.id, vents.id]);
  expect(toast).toHaveBeenLastCalledWith('Restored 3 trackers.', expect.anything());
  toast.mock.lastCall?.[1].action.onClick();
  expect(trackers.deleteTrackers).toHaveBeenCalledWith([gutters.id, smoke.id, vents.id]);
});

it('has nothing to choose with only one', () => {
  show([gutters]);
  expect(screen.queryByRole('checkbox')).toBeNull();
});

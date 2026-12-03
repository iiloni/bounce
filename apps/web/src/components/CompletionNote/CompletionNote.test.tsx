import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CompletionNote } from './CompletionNote';

const editCompletion = vi.hoisted(() => vi.fn());
vi.mock('@/lib/completions', () => ({ editCompletion }));

beforeEach(() => {
  editCompletion.mockClear();
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
});
afterEach(() => vi.unstubAllGlobals());

it('adds a short note to the completion just logged', () => {
  const onClose = vi.fn();
  render(<CompletionNote completionId="completion-1" onClose={onClose} />);
  const dialog = screen.getByRole('dialog', { name: 'Add a note' });
  expect(screen.getByLabelText('Note')).toHaveFocus();
  fireEvent.change(screen.getByLabelText('Note'), { target: { value: '  New fitted set  ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
  expect(editCompletion).toHaveBeenCalledWith('completion-1', { note: 'New fitted set' });
  expect(onClose).toHaveBeenCalled();
  expect(dialog).toHaveTextContent('Add a note');
});

it('saves nothing for an empty note', () => {
  const onClose = vi.fn();
  render(<CompletionNote completionId="completion-1" onClose={onClose} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save note' }));
  expect(editCompletion).not.toHaveBeenCalled();
  expect(onClose).toHaveBeenCalled();
});

it('is closed until a completion is named', () => {
  render(<CompletionNote completionId={null} onClose={vi.fn()} />);
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
});

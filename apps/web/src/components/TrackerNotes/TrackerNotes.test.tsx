import type { Tracker } from '@bounce/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  saveNotes: vi.fn((_id: string, _document: unknown) => true),
  toastError: vi.fn(),
}));
vi.mock('@/lib/auth', () => ({ getSignedInUser: () => ({ id: 'ada' }) }));
vi.mock('@/lib/trackers', () => ({ saveNotes: mocks.saveNotes }));
vi.mock('@/lib/collections', () => ({ trackersCollection: { get: () => ({ id: 'tracker-1' }) } }));
vi.mock('sonner', () => ({ toast: { error: mocks.toastError } }));
// BlockNote itself is the editor's own concern; this stands in for it, typing whole paragraphs.
vi.mock('@/components/DescriptionEditor/LazyDescriptionEditor', () => ({
  LazyDescriptionEditor: ({
    initialContent,
    onChange,
    autoFocus,
  }: {
    initialContent: { content: { text?: string }[] }[];
    onChange: (document: object[]) => void;
    autoFocus: boolean;
  }) => (
    <textarea
      aria-label="Notes editor"
      data-autofocus={autoFocus}
      defaultValue={initialContent.map(({ content }) => content[0]?.text ?? '').join('\n')}
      onChange={(event) =>
        onChange(
          event.target.value
            .split('\n')
            .map((line) => ({ type: 'paragraph', content: [{ type: 'text', text: line }] })),
        )
      }
    />
  ),
}));

const { TrackerNotes } = await import('./TrackerNotes');
const { readNoteDraft, storeNoteDraft } = await import('@/lib/noteDrafts');

const paragraph = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
const tracker = (changes: Partial<Tracker> = {}) =>
  ({ id: 'tracker-1', notes: null, deletedAt: null, ...changes }) as Tracker;

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => vi.useRealTimers());

describe('TrackerNotes', () => {
  it('offers Add notes when there are none, and nothing on a deleted tracker', () => {
    const { rerender } = render(<TrackerNotes tracker={tracker()} />);
    expect(screen.getByRole('button', { name: 'Add notes' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).toBeNull();
    rerender(<TrackerNotes tracker={tracker({ deletedAt: '2026-12-01T00:00:00.000Z' })} />);
    expect(screen.queryByRole('button', { name: 'Add notes' })).toBeNull();
  });

  it('shows the notes as a preview, with plain text from before too', () => {
    render(<TrackerNotes tracker={tracker({ notes: 'Spare set\nin the hall' as never })} />);
    const section = screen.getByRole('region', { name: 'Notes' });
    expect(section).toHaveTextContent('Spare setin the hall');
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit notes' })).toBeInTheDocument();
  });

  it('keeps every change as a draft, and Done saves it and forgets it', () => {
    render(<TrackerNotes tracker={tracker({ notes: [paragraph('Old')] })} />);
    const edit = screen.getByRole('button', { name: 'Edit notes' });
    edit.focus();
    fireEvent.click(edit);
    // The focus Edit notes had never passes to Done, where a key would close the editor.
    expect(screen.getByRole('button', { name: 'Done' })).not.toBe(edit);
    expect(screen.getByRole('button', { name: 'Done' })).not.toHaveFocus();
    const editor = screen.getByRole('textbox', { name: 'Notes editor' });
    expect(editor).toHaveValue('Old');
    expect(editor).toHaveAttribute('data-autofocus', 'true');
    expect(readNoteDraft('tracker-1')).toBeNull();
    fireEvent.change(editor, { target: { value: 'New' } });
    expect(readNoteDraft('tracker-1')).toMatchObject({
      document: [paragraph('New')],
      base: [paragraph('Old')],
    });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(mocks.saveNotes).toHaveBeenCalledWith('tracker-1', [paragraph('New')]);
    expect(readNoteDraft('tracker-1')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('opens with a draft a reload left, without raising the keyboard', () => {
    storeNoteDraft('tracker-1', {
      document: [paragraph('Typed before the reload')],
      base: null,
      editorKey: 'one',
    });
    render(<TrackerNotes tracker={tracker()} />);
    const editor = screen.getByRole('textbox', { name: 'Notes editor' });
    expect(editor).toHaveValue('Typed before the reload');
    expect(editor).toHaveAttribute('data-autofocus', 'false');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says when another device changed the notes, and can take theirs', () => {
    storeNoteDraft('tracker-1', { document: [paragraph('Mine')], base: null, editorKey: 'one' });
    render(<TrackerNotes tracker={tracker({ notes: [paragraph('Theirs')] })} />);
    expect(screen.getByRole('status')).toHaveTextContent('changed on another device');
    fireEvent.click(screen.getByRole('button', { name: 'Use theirs' }));
    expect(readNoteDraft('tracker-1')).toBeNull();
    expect(screen.getByRole('textbox', { name: 'Notes editor' })).toHaveValue('Theirs');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('saves the draft when the tracker closes', () => {
    vi.useFakeTimers();
    const { unmount } = render(<TrackerNotes tracker={tracker()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add notes' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Left open' } });
    unmount();
    act(() => vi.runAllTimers());
    expect(mocks.saveNotes).toHaveBeenCalledWith('tracker-1', [paragraph('Left open')]);
    expect(readNoteDraft('tracker-1')).toBeNull();
  });

  it('keeps the draft and says so when saving fails', () => {
    mocks.saveNotes.mockImplementationOnce(() => {
      throw new Error('This account is signing out.');
    });
    render(<TrackerNotes tracker={tracker()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add notes' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Kept' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Could not save the notes');
    expect(readNoteDraft('tracker-1')).toMatchObject({ document: [paragraph('Kept')] });
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });

  it('keeps the draft and says so when saving as the tracker closes fails', () => {
    vi.useFakeTimers();
    mocks.saveNotes.mockImplementationOnce(() => {
      throw new Error('This account is signing out.');
    });
    const { unmount } = render(<TrackerNotes tracker={tracker()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add notes' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Kept' } });
    unmount();
    act(() => vi.runAllTimers());
    expect(mocks.toastError).toHaveBeenCalledWith(
      'Could not save the notes. They are kept on this device.',
    );
    expect(readNoteDraft('tracker-1')).toMatchObject({ document: [paragraph('Kept')] });
  });

  it('says another device changed the notes even when the device could not keep a draft', () => {
    const { rerender } = render(<TrackerNotes tracker={tracker()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Add notes' }));
    const full = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Full', 'QuotaExceededError');
    });
    try {
      fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Mine' } });
      expect(screen.getByRole('alert')).toHaveTextContent('could not keep a draft');
      rerender(<TrackerNotes tracker={tracker({ notes: [paragraph('Theirs')] })} />);
      expect(screen.getByRole('status')).toHaveTextContent('changed on another device');
    } finally {
      full.mockRestore();
    }
  });

  it('leaves the editor on Escape without closing the pane around it', () => {
    const outside = vi.fn();
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: listens for what escapes the notes.
      <div onKeyDown={outside}>
        <TrackerNotes tracker={tracker()} />
      </div>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Add notes' }));
    fireEvent.keyDown(screen.getByRole('textbox'), { key: 'Escape' });
    expect(outside).not.toHaveBeenCalled();
    expect(screen.queryByRole('textbox')).toBeNull();
  });
});

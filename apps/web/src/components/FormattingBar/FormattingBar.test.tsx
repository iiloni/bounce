import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type {
  EditorControls,
  FormattingState,
} from '@/components/DescriptionEditor/editorControls';
import { FormattingBar } from './FormattingBar';

function fakeControls(state: Partial<FormattingState> = {}): EditorControls {
  const full: FormattingState = {
    styles: { bold: false, italic: false, underline: false, strike: false },
    block: 'paragraph',
    link: null,
    canIndent: false,
    canOutdent: false,
    canUndo: false,
    canRedo: false,
    ...state,
  };
  return {
    getState: () => full,
    subscribe: () => () => {},
    toggleStyle: vi.fn(),
    toggleBlock: vi.fn(),
    setLink: vi.fn(),
    removeLink: vi.fn(),
    dismissMenu: vi.fn(() => false),
    focus: vi.fn(),
    indent: vi.fn(),
    outdent: vi.fn(),
    undo: vi.fn(),
    redo: vi.fn(),
  };
}

describe('FormattingBar', () => {
  it('shows which styles and block type are active', () => {
    render(
      <FormattingBar
        controls={fakeControls({
          styles: { bold: true, italic: false, underline: false, strike: false },
          block: 'checkListItem',
        })}
      />,
    );
    expect(screen.getByRole('button', { name: 'Bold' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: 'Italic' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Checklist' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
  });

  it('formats through the controls, and only what it can', () => {
    const controls = fakeControls({ canIndent: true, canUndo: true });
    render(<FormattingBar controls={controls} />);
    fireEvent.click(screen.getByRole('button', { name: 'Italic' }));
    fireEvent.click(screen.getByRole('button', { name: 'Heading' }));
    fireEvent.click(screen.getByRole('button', { name: 'Indent' }));
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(controls.toggleStyle).toHaveBeenCalledWith('italic');
    expect(controls.toggleBlock).toHaveBeenCalledWith('heading');
    expect(controls.indent).toHaveBeenCalledOnce();
    expect(controls.undo).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Outdent' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Redo' })).toBeDisabled();
  });

  it('is disabled until an editor hands it controls', () => {
    render(<FormattingBar controls={null} />);
    expect(screen.getByRole('button', { name: 'Bold' })).toBeDisabled();
  });

  it('links the selection to an address typed without a scheme', () => {
    const controls = fakeControls();
    render(<FormattingBar controls={controls} />);
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    const field = screen.getByRole('textbox', { name: 'Link address' });
    fireEvent.change(field, { target: { value: 'javascript:alert(1)' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    expect(controls.setLink).not.toHaveBeenCalled();
    expect(field).toHaveAccessibleDescription('Enter a web, mail or phone address.');
    fireEvent.change(field, { target: { value: 'example.com/filter' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add link' }));
    expect(controls.setLink).toHaveBeenCalledWith('https://example.com/filter');
    expect(screen.queryByRole('textbox', { name: 'Link address' })).toBeNull();
  });

  it('edits or removes the link the selection is in, and Escape leaves the field', () => {
    const controls = fakeControls({ link: 'https://example.com/old' });
    const outside = vi.fn();
    render(
      // biome-ignore lint/a11y/noStaticElementInteractions: listens for what escapes the bar.
      <div onKeyDown={outside}>
        <FormattingBar controls={controls} />
      </div>,
    );
    expect(screen.getByRole('button', { name: 'Link' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    expect(screen.getByRole('textbox', { name: 'Link address' })).toHaveValue(
      'https://example.com/old',
    );
    fireEvent.keyDown(screen.getByRole('textbox', { name: 'Link address' }), { key: 'Escape' });
    expect(outside).not.toHaveBeenCalled();
    expect(controls.focus).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    expect(controls.removeLink).toHaveBeenCalledOnce();
  });

  it('hands the editor its focus back when Link closes the field', () => {
    const controls = fakeControls();
    render(<FormattingBar controls={controls} />);
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    expect(controls.focus).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Link' }));
    expect(screen.queryByRole('textbox', { name: 'Link address' })).toBeNull();
    expect(controls.focus).toHaveBeenCalledOnce();
  });
});

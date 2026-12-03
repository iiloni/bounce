import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { TagPicker } from './TagPicker';

const mocks = vi.hoisted(() => ({ createTag: vi.fn(() => 'tag-new') }));
vi.mock('@/lib/tags', () => ({
  useTags: () => ({
    tags: [
      { id: 'tag-1', name: 'Outdoor', createdAt: '', updatedAt: '' },
      { id: 'tag-2', name: 'Quick', createdAt: '', updatedAt: '' },
    ],
    isLoading: false,
  }),
  createTag: mocks.createTag,
}));

it('turns tags on and off, and makes one in place that it turns on', () => {
  const onChange = vi.fn();
  render(<TagPicker value={['tag-2']} onChange={onChange} />);
  expect(screen.getByRole('checkbox', { name: 'Quick' })).toBeChecked();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Outdoor' }));
  expect(onChange).toHaveBeenLastCalledWith(['tag-1', 'tag-2']);

  fireEvent.click(screen.getByRole('button', { name: 'New tag' }));
  expect(screen.getByRole('button', { name: 'Add tag' })).toBeDisabled();
  fireEvent.change(screen.getByLabelText('Tag name'), { target: { value: ' Weekend ' } });
  fireEvent.keyDown(screen.getByLabelText('Tag name'), { key: 'Enter' });
  expect(mocks.createTag).toHaveBeenCalledWith('Weekend');
  expect(onChange).toHaveBeenLastCalledWith(['tag-2', 'tag-new']);
  expect(screen.getByRole('button', { name: 'New tag' })).toHaveFocus();
});

it('picks the tag a new name matches rather than making a twin', () => {
  const onChange = vi.fn();
  mocks.createTag.mockClear();
  render(<TagPicker value={[]} onChange={onChange} />);
  fireEvent.click(screen.getByRole('button', { name: 'New tag' }));
  fireEvent.change(screen.getByLabelText('Tag name'), { target: { value: '  quick ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));
  expect(mocks.createTag).not.toHaveBeenCalled();
  expect(onChange).toHaveBeenLastCalledWith(['tag-2']);
});

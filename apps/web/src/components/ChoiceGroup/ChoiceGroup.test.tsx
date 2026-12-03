import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { ChoiceGroup, ChoiceToggles } from './ChoiceGroup';

const levels = [
  { value: 'low', label: 'Low' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
] as const;

it('chooses one option of a named group', () => {
  const onChange = vi.fn();
  render(
    <ChoiceGroup
      legend="Priority"
      name="priority"
      value="normal"
      onChange={onChange}
      options={levels}
    />,
  );
  const group = screen.getByRole('group', { name: 'Priority' });
  expect(group).toContainElement(screen.getByRole('radio', { name: 'Normal' }));
  expect(screen.getByRole('radio', { name: 'Normal' })).toBeChecked();
  fireEvent.click(screen.getByRole('radio', { name: 'High' }));
  expect(onChange).toHaveBeenCalledWith('high');
});

it('turns options on and off in their own order, keeping the minimum', () => {
  const onChange = vi.fn();
  const { rerender } = render(
    <ChoiceToggles
      legend="Days"
      values={['high']}
      onChange={onChange}
      options={levels}
      minimum={1}
    />,
  );
  expect(screen.getByRole('checkbox', { name: 'High' })).toBeDisabled();
  fireEvent.click(screen.getByRole('checkbox', { name: 'Low' }));
  expect(onChange).toHaveBeenLastCalledWith(['low', 'high']);
  rerender(
    <ChoiceToggles
      legend="Days"
      values={['high', 'low']}
      onChange={onChange}
      options={levels}
      minimum={1}
    />,
  );
  fireEvent.click(screen.getByRole('checkbox', { name: 'High' }));
  expect(onChange).toHaveBeenLastCalledWith(['low']);
});

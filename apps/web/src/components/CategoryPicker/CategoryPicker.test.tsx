import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { CategoryMark } from './CategoryPicker';

it('marks a category with its icon, a dot of its color, or nothing', () => {
  const icon = render(<CategoryMark icon="bed" color="blue" />);
  expect(icon.container.querySelector('svg')).toHaveClass('lucide-bed');
  icon.unmount();
  const dot = render(<CategoryMark icon={null} color="blue" />);
  expect(dot.container.querySelector('[data-color="blue"] .rounded-full')).not.toBeNull();
  dot.unmount();
  expect(render(<CategoryMark icon={null} color={null} />).container).toBeEmptyDOMElement();
});

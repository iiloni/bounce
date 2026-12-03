import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { PrimaryTagMark } from './PrimaryTagPicker';

it('marks a tag with its icon, a dot of its color, or nothing', () => {
  const icon = render(<PrimaryTagMark icon="bed" color="blue" />);
  expect(icon.container.querySelector('svg')).toHaveClass('lucide-bed');
  icon.unmount();
  const dot = render(<PrimaryTagMark icon={null} color="blue" />);
  expect(dot.container.querySelector('[data-color="blue"] .rounded-full')).not.toBeNull();
  dot.unmount();
  expect(render(<PrimaryTagMark icon={null} color={null} />).container).toBeEmptyDOMElement();
});

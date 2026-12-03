import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { CATEGORY_ICONS, CategoryIcon, iconName } from './CategoryIcon';

it('names icons for people, and fits the names a category may store', () => {
  expect(iconName('spray-can')).toBe('Spray can');
  expect(iconName('trash-2')).toBe('Trash');
  for (const icon of CATEGORY_ICONS) expect(icon).toMatch(/^[a-z][a-z0-9-]*$/);
});

it('draws an icon it does not know as a tag', () => {
  const { container } = render(<CategoryIcon name="from-a-newer-app" />);
  expect(container.querySelector('svg')).toHaveClass('lucide-tag');
});

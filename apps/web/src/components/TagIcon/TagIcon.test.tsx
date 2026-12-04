import { TAG_ICONS } from '@bounce/shared';
import { render } from '@testing-library/react';
import { expect, it } from 'vitest';
import { iconName, TagIcon } from './TagIcon';

it('names icons for people, and fits the names a tag may store', () => {
  expect(iconName('spray-can')).toBe('Spray can');
  expect(iconName('trash-2')).toBe('Trash');
  for (const icon of TAG_ICONS) expect(icon).toMatch(/^[a-z][a-z0-9-]*$/);
});

it('draws an icon it does not know as a tag', () => {
  const { container } = render(<TagIcon name="from-a-newer-app" />);
  expect(container.querySelector('svg')).toHaveClass('lucide-tag');
});

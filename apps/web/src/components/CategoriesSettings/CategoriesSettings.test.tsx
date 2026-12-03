import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';

vi.mock('@/components/CategoryManager/CategoryManager', () => ({
  CategoryManager: () => <h2>Categories</h2>,
}));
vi.mock('@/components/TagManager/TagManager', () => ({ TagManager: () => <h2>Tags</h2> }));

import { CategoriesSettings } from './CategoriesSettings';

it('shows categories, then tags', () => {
  render(<CategoriesSettings />);
  expect(screen.getAllByRole('heading').map(({ textContent }) => textContent)).toEqual([
    'Categories',
    'Tags',
  ]);
});

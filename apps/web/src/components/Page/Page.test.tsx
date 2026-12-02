import { render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { Page } from './Page';

vi.mock('@/components/PageHeader/PageHeader', () => ({
  PageHeader: ({ title }: { title: string }) => <h1>{title}</h1>,
}));
vi.mock('@/components/SessionNotice/SessionNotice', () => ({
  SessionNotice: () => <p role="alert">Your session has ended.</p>,
}));

beforeEach(() => vi.clearAllMocks());

it('puts the title over why the server turns the page down, and the content', () => {
  render(
    <Page title="Insights">
      <p>The content</p>
    </Page>,
  );
  expect(screen.getByRole('heading', { name: 'Insights' })).toBeInTheDocument();
  expect(screen.getByRole('alert')).toHaveTextContent('Your session has ended.');
  expect(screen.getByText('The content')).toBeInTheDocument();
});

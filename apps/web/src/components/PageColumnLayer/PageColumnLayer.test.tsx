import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PageColumnLayer } from './PageColumnLayer';

describe('PageColumnLayer', () => {
  it('clips what it holds to the page column, between the dock and a tracker pane', () => {
    render(
      <PageColumnLayer>
        <header>Pulse</header>
      </PageColumnLayer>,
    );
    const layer = screen.getByRole('banner').parentElement;
    expect(layer).toHaveAttribute('data-page-column-layer');
    expect(layer).toHaveClass(
      'fixed',
      'overflow-clip',
      'left-[var(--dock-inline-space)]',
      'right-[var(--detail-pane,0px)]',
    );
  });

  it('takes another edge for UI that starts before the column', () => {
    render(
      <PageColumnLayer className="left-3">
        <div>Filters</div>
      </PageColumnLayer>,
    );
    const layer = screen.getByText('Filters').parentElement;
    expect(layer).toHaveClass('left-3');
    expect(layer).not.toHaveClass('left-[var(--dock-inline-space)]');
  });
});

import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { notesBlocks } from '@/lib/notes';
import { DescriptionPreview } from './DescriptionPreview';

const text = (value: string, styles = {}) => ({ type: 'text', text: value, styles });

describe('DescriptionPreview', () => {
  it('draws headings, lists, checks, styles and links', () => {
    render(
      <DescriptionPreview
        blocks={notesBlocks([
          { type: 'heading', props: { level: 1 }, content: [text('Filter')] },
          { type: 'numberedListItem', content: [text('Turn off the water')] },
          { type: 'numberedListItem', content: [text('Swap it')] },
          { type: 'paragraph', content: [text('Part '), text('XWF', { bold: true })] },
          { type: 'numberedListItem', content: [text('Fresh list')] },
          { type: 'checkListItem', props: { checked: true }, content: [text('Ordered')] },
          {
            type: 'bulletListItem',
            content: [{ type: 'link', href: 'https://example.com/xwf', content: [text('Shop')] }],
            children: [{ type: 'paragraph', content: [text('Nested')] }],
          },
        ])}
      />,
    );
    expect(screen.getByRole('heading', { level: 4, name: 'Filter' })).toBeInTheDocument();
    expect(screen.getByText('Swap it').previousSibling).toHaveTextContent('2.');
    expect(screen.getByText('Fresh list').previousSibling).toHaveTextContent('1.');
    expect(screen.getByText('XWF')).toHaveClass('font-bold');
    expect(screen.getByRole('img', { name: 'Done' })).toBeInTheDocument();
    const link = screen.getByRole('link', { name: 'Shop' });
    expect(link).toHaveAttribute('href', 'https://example.com/xwf');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    expect(screen.getByText('Nested')).toBeInTheDocument();
  });

  it('keeps a link it would not open as text', () => {
    render(
      <DescriptionPreview
        blocks={notesBlocks([
          {
            type: 'paragraph',
            content: [{ type: 'link', href: 'javascript:alert(1)', content: [text('Click')] }],
          },
        ])}
      />,
    );
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Click')).toBeInTheDocument();
  });
});

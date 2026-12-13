import { Fragment, type ReactNode } from 'react';
import { type NoteBlock, type NoteInline, type NoteText, safeHref } from '@/lib/notes';
import { cn } from '@/lib/utils';

/**
 * A tracker's notes drawn without the editor, which loads only to edit them: Throw's preview,
 * for reading. Links open, in a new tab; checkboxes show, and change in the editor.
 */
export function DescriptionPreview({
  blocks,
  className,
}: {
  blocks: readonly NoteBlock[];
  className?: string;
}) {
  return <div className={cn('notes-preview', className)}>{blockList(blocks)}</div>;
}

function blockList(blocks: readonly NoteBlock[]) {
  let number = 0;
  return blocks.map((block, index) => {
    number = block.type === 'numberedListItem' ? number + 1 : 0;
    return (
      <div key={block.id ?? index} className="notes-preview-block">
        {body(block, number)}
        {block.children.length > 0 && (
          <div className="notes-preview-children">{blockList(block.children)}</div>
        )}
      </div>
    );
  });
}

function body(block: NoteBlock, number: number): ReactNode {
  const text = block.content.length > 0 ? inline(block.content) : <br />;
  switch (block.type) {
    case 'heading': {
      // Below the pane's title and the section's own heading.
      const Heading = `h${(block.props.level ?? 3) + 3}` as 'h4' | 'h5' | 'h6';
      return (
        <Heading className="notes-preview-heading" data-level={block.props.level ?? 3}>
          {text}
        </Heading>
      );
    }
    case 'checkListItem':
      return (
        <p className="notes-preview-item">
          <span
            role="img"
            aria-label={block.props.checked ? 'Done' : 'Not done'}
            data-checked={block.props.checked || undefined}
            className="notes-preview-check"
          />
          <span className={cn(block.props.checked && 'text-muted-foreground line-through')}>
            {text}
          </span>
        </p>
      );
    case 'bulletListItem':
      return (
        <p className="notes-preview-item">
          <span aria-hidden className="notes-preview-marker">
            •
          </span>
          <span>{text}</span>
        </p>
      );
    case 'numberedListItem':
      return (
        <p className="notes-preview-item">
          <span aria-hidden className="notes-preview-marker tabular-nums">
            {number}.
          </span>
          <span>{text}</span>
        </p>
      );
    default:
      return <p>{text}</p>;
  }
}

function inline(content: readonly NoteInline[]) {
  return content.map((item, index) => {
    if (item.type === 'text') return styled(item, index);
    const href = safeHref(item.href);
    const children = item.content.map(styled);
    return href ? (
      <a
        // biome-ignore lint/suspicious/noArrayIndexKey: the runs of one fixed block
        key={index}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="notes-link"
      >
        {children}
      </a>
    ) : (
      // biome-ignore lint/suspicious/noArrayIndexKey: the runs of one fixed block
      <Fragment key={index}>{children}</Fragment>
    );
  });
}

function styled({ text, styles }: NoteText, index: number) {
  const plain = !styles.bold && !styles.italic && !styles.underline && !styles.strike;
  // The runs of one fixed block, which have nothing else to tell them apart.
  return plain ? (
    <Fragment key={index}>{text}</Fragment>
  ) : (
    <span
      key={index}
      className={cn(
        styles.bold && 'font-bold',
        styles.italic && 'italic',
        styles.underline && 'underline',
        styles.strike && 'line-through',
        styles.underline && styles.strike && '[text-decoration-line:underline_line-through]',
      )}
    >
      {text}
    </span>
  );
}

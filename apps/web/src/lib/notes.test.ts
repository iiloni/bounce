import { describe, expect, it } from 'vitest';
import { hasNotes, linkHref, notesBlocks, safeHref, sameNotes, storedNotes } from './notes';

const text = (value: string, styles = {}) => ({ type: 'text', text: value, styles });

describe('notes as blocks', () => {
  it('keep the editor’s text blocks, their styles, links, checks and nesting', () => {
    expect(
      notesBlocks([
        {
          id: 'a',
          type: 'heading',
          props: { level: 2, textColor: 'red' },
          content: [text('Filter', { bold: true, textColor: 'blue', code: true })],
          children: [],
        },
        {
          id: 'b',
          type: 'checkListItem',
          props: { checked: true },
          content: [
            text('Buy from '),
            { type: 'link', href: 'https://example.com', content: [text('the shop')] },
          ],
          children: [{ type: 'bulletListItem', content: 'Size 20×25' }],
        },
      ]),
    ).toEqual([
      {
        id: 'a',
        type: 'heading',
        props: { level: 2 },
        content: [{ type: 'text', text: 'Filter', styles: { bold: true } }],
        children: [],
      },
      {
        id: 'b',
        type: 'checkListItem',
        props: { checked: true },
        content: [
          { type: 'text', text: 'Buy from ', styles: {} },
          {
            type: 'link',
            href: 'https://example.com',
            content: [{ type: 'text', text: 'the shop', styles: {} }],
          },
        ],
        children: [
          {
            type: 'bulletListItem',
            props: {},
            content: [{ type: 'text', text: 'Size 20×25', styles: {} }],
            children: [],
          },
        ],
      },
    ]);
  });

  it('keep the words of blocks the editor does not have, and drop the rest', () => {
    expect(
      notesBlocks([
        { type: 'codeBlock', props: { language: 'bash' }, content: [text('make clean')] },
        { type: 'image', props: { url: 'https://example.com/a.png' } },
        {
          type: 'table',
          content: { rows: [{ cells: [[text('Part')], [text('A12')]] }, { cells: [] }] },
        },
        'stray',
        null,
      ]),
    ).toEqual([
      { type: 'paragraph', props: {}, content: [text('make clean')], children: [] },
      {
        type: 'paragraph',
        props: {},
        content: [text('Part'), text(' · '), text('A12')],
        children: [],
      },
    ]);
  });

  it('read plain text as a paragraph a line, and anything else as nothing', () => {
    expect(notesBlocks('One\r\nTwo')).toEqual([
      { type: 'paragraph', props: {}, content: [text('One')], children: [] },
      { type: 'paragraph', props: {}, content: [text('Two')], children: [] },
    ]);
    expect(notesBlocks(null)).toEqual([]);
    expect(notesBlocks({ type: 'paragraph' })).toEqual([]);
    expect(notesBlocks(42)).toEqual([]);
  });

  it('keep every block of a long document, which saving writes back whole', () => {
    const long = Array.from({ length: 2500 }, (_, index) => ({
      type: 'paragraph',
      content: [text(`Line ${index}`)],
    }));
    const read = notesBlocks(long);
    expect(read).toHaveLength(2500);
    expect(read.at(-1)?.content).toEqual([text('Line 2499')]);
  });

  it('are something only with text', () => {
    expect(hasNotes(null)).toBe(false);
    expect(hasNotes([{ type: 'paragraph', content: [] }, { type: 'checkListItem' }])).toBe(false);
    expect(hasNotes([{ type: 'paragraph', content: [text('  ')] }])).toBe(false);
    expect(hasNotes([{ type: 'paragraph', children: [{ content: 'x' }] }])).toBe(true);
    expect(storedNotes([{ type: 'paragraph', content: [] }])).toBeNull();
    expect(storedNotes([{ type: 'paragraph', content: [text('x')] }])).toHaveLength(1);
  });

  it('are the same whatever order their fields are in', () => {
    expect(sameNotes([{ a: 1, b: { c: 2, d: 3 } }], [{ b: { d: 3, c: 2 }, a: 1 }])).toBe(true);
    expect(sameNotes([{ a: 1 }], [{ a: 2 }])).toBe(false);
    expect(sameNotes(null, undefined)).toBe(true);
  });
});

describe('links', () => {
  it('open only web, mail and phone addresses', () => {
    expect(safeHref('https://example.com/a?b=1')).toBe('https://example.com/a?b=1');
    expect(safeHref('mailto:a@example.com')).toBe('mailto:a@example.com');
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('data:text/html,hi')).toBeNull();
    expect(safeHref('not a url')).toBeNull();
  });

  it('typed without a scheme are web addresses', () => {
    expect(linkHref('example.com/filters')).toBe('https://example.com/filters');
    expect(linkHref('example.com:8080')).toBe('https://example.com:8080/');
    expect(linkHref('tel:+15551234')).toBe('tel:+15551234');
    expect(linkHref('javascript:alert(1)')).toBeNull();
    expect(linkHref('  ')).toBeNull();
  });
});

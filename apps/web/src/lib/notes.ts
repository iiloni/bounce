/**
 * A tracker's notes (`docs/spec.md`, "Organization"): BlockNote JSON, text only. Headings,
 * paragraphs, lists and checklists, with bold, italic, underline, strikethrough and links.
 *
 * Whatever a row holds is read through `notesBlocks` first, by the preview and the editor alike,
 * so a document from an older client, another editor or plain text never breaks a tracker: a
 * block the editor does not have keeps its text as a paragraph, and the rest is dropped.
 */

export type NoteStyle = 'bold' | 'italic' | 'underline' | 'strike';
export const NOTE_STYLES: readonly NoteStyle[] = ['bold', 'italic', 'underline', 'strike'];

export type NoteText = { type: 'text'; text: string; styles: Partial<Record<NoteStyle, true>> };
export type NoteLink = { type: 'link'; href: string; content: NoteText[] };
export type NoteInline = NoteText | NoteLink;

export type NoteBlockType =
  | 'paragraph'
  | 'heading'
  | 'bulletListItem'
  | 'numberedListItem'
  | 'checkListItem';

export type NoteBlock = {
  id?: string;
  type: NoteBlockType;
  props: { level?: 1 | 2 | 3; checked?: boolean };
  content: NoteInline[];
  children: NoteBlock[];
};

const BLOCK_TYPES = new Set<string>([
  'paragraph',
  'heading',
  'bulletListItem',
  'numberedListItem',
  'checkListItem',
]);

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** A long document still opens quickly; nobody keeps this much reference text on a chore. */
const MAX_BLOCKS = 2000;

function styles(value: unknown): NoteText['styles'] {
  if (!isObject(value)) return {};
  return Object.fromEntries(
    NOTE_STYLES.filter((style) => value[style] === true).map((style) => [style, true]),
  );
}

function texts(value: unknown): NoteText[] {
  if (typeof value === 'string') return value ? [{ type: 'text', text: value, styles: {} }] : [];
  if (Array.isArray(value)) return value.flatMap(texts);
  if (!isObject(value)) return [];
  if (typeof value.text === 'string') {
    return value.text ? [{ type: 'text', text: value.text, styles: styles(value.styles) }] : [];
  }
  return texts(value.content);
}

function inline(value: unknown): NoteInline[] {
  if (Array.isArray(value)) return value.flatMap(inline);
  if (isObject(value) && value.type === 'link' && typeof value.href === 'string') {
    const content = texts(value.content);
    return content.length > 0 ? [{ type: 'link', href: value.href, content }] : [];
  }
  return texts(value);
}

/** The text of a table, row by row, for a block the editor does not have. */
function tableRows(content: unknown): NoteInline[][] {
  if (!isObject(content) || !Array.isArray(content.rows)) return [];
  return content.rows.filter(isObject).map((row) =>
    (Array.isArray(row.cells) ? row.cells : []).flatMap((cell, index) => {
      const text = inline(isObject(cell) && 'content' in cell ? cell.content : cell);
      return index === 0 || text.length === 0
        ? text
        : [{ type: 'text', text: ' · ', styles: {} } satisfies NoteText, ...text];
    }),
  );
}

function blocks(value: unknown, budget: { left: number }): NoteBlock[] {
  if (!Array.isArray(value)) return [];
  const result: NoteBlock[] = [];
  for (const row of value) {
    if (budget.left <= 0) break;
    if (!isObject(row)) continue;
    const children = blocks(row.children, budget);
    const id = typeof row.id === 'string' && row.id ? row.id : undefined;
    const props = isObject(row.props) ? row.props : {};
    const type = typeof row.type === 'string' ? row.type : 'paragraph';
    if (type === 'table') {
      for (const content of tableRows(row.content)) {
        if (content.length === 0) continue;
        budget.left -= 1;
        result.push({ type: 'paragraph', props: {}, content, children: [] });
      }
      result.push(...children);
      continue;
    }
    const content = inline(row.content);
    budget.left -= 1;
    if (BLOCK_TYPES.has(type)) {
      const block: NoteBlock = {
        ...(id && { id }),
        type: type as NoteBlockType,
        props: {},
        content,
        children,
      };
      if (type === 'heading') {
        const level = Number(props.level);
        block.props.level = level === 1 || level === 2 ? level : 3;
      }
      if (type === 'checkListItem') block.props.checked = props.checked === true;
      result.push(block);
    } else if (content.length > 0 || children.length > 0) {
      // A code block, quote, image caption or anything newer keeps its words as a paragraph.
      result.push({ ...(id && { id }), type: 'paragraph', props: {}, content, children });
    }
  }
  return result;
}

/**
 * The blocks of a tracker's notes, as this app reads and writes them. Plain text becomes one
 * paragraph per line; anything else that is not a document is no notes.
 */
export function notesBlocks(notes: unknown): NoteBlock[] {
  if (typeof notes === 'string') {
    return notes
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .map((line) => ({ type: 'paragraph', props: {}, content: texts(line), children: [] }));
  }
  return blocks(notes, { left: MAX_BLOCKS });
}

function hasText(block: NoteBlock): boolean {
  return (
    block.content.some((item) => (item.type === 'link' ? true : item.text.trim().length > 0)) ||
    block.children.some(hasText)
  );
}

/** Whether there is anything to show: empty paragraphs and list items are nothing. */
export function hasNotes(notes: unknown) {
  return notesBlocks(notes).some(hasText);
}

/** What to store: null for a document with no text, so the tracker offers Add notes again. */
export function storedNotes(document: readonly Json[]): Json[] | null {
  return hasNotes(document) ? [...document] : null;
}

/** JSON with its objects' keys in order: Postgres keeps jsonb keys in an order of its own. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, canonical(value[key])]),
  );
}

/** Whether two notes are the same document, whatever order their fields came in. */
export function sameNotes(a: unknown, b: unknown) {
  return JSON.stringify(canonical(a ?? null)) === JSON.stringify(canonical(b ?? null));
}

const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:', 'tel:']);

/**
 * A link's address if it is one to open: web, mail and phone links. A script or data URL that
 * reached the notes from a paste or another client stays text.
 */
export function safeHref(href: string): string | null {
  try {
    const url = new URL(href.trim());
    return SAFE_PROTOCOLS.has(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * An address typed into the link field: a bare `example.com/part` is a web address. Null when
 * it is not one this app would open.
 */
export function linkHref(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  const withScheme = /^([a-z][a-z\d+.-]*:\/\/|mailto:|tel:)/i.test(text) ? text : `https://${text}`;
  return safeHref(withScheme);
}

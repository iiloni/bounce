import '@blocknote/shadcn/style.css';
import {
  type BlockNoteEditor,
  BlockNoteSchema,
  createHeadingBlockSpec,
  defaultBlockSpecs,
  defaultInlineContentSpecs,
  defaultStyleSpecs,
} from '@blocknote/core';
import {
  filterSuggestionItems,
  HistoryExtension,
  SuggestionMenu,
} from '@blocknote/core/extensions';
import { en } from '@blocknote/core/locales';
import {
  getDefaultReactSlashMenuItems,
  SuggestionMenuController,
  useCreateBlockNote,
} from '@blocknote/react';
import { BlockNoteView } from '@blocknote/shadcn';
import { useEffect, useMemo, useState } from 'react';
import { type NoteBlock, safeHref } from '@/lib/notes';
import { useResolvedTheme } from '@/lib/theme';
import type { EditorControls, FormattingState, TextStyle } from './editorControls';
import { keepTappedCaret } from './tapFocus';

/**
 * Throw's editor, narrowed to reference text: headings, paragraphs, lists and checklists, with
 * bold, italic, underline, strikethrough and links. No code blocks, so no Shiki, and no files,
 * tables, colors or alignment, which the preview could not show.
 */
export const notesEditorSchema = BlockNoteSchema.create({
  blockSpecs: {
    paragraph: defaultBlockSpecs.paragraph,
    heading: createHeadingBlockSpec({ levels: [1, 2, 3], allowToggleHeadings: false }),
    bulletListItem: defaultBlockSpecs.bulletListItem,
    numberedListItem: defaultBlockSpecs.numberedListItem,
    checkListItem: defaultBlockSpecs.checkListItem,
  },
  inlineContentSpecs: defaultInlineContentSpecs,
  styleSpecs: {
    bold: defaultStyleSpecs.bold,
    italic: defaultStyleSpecs.italic,
    underline: defaultStyleSpecs.underline,
    strike: defaultStyleSpecs.strike,
  },
});

type Editor = BlockNoteEditor<
  typeof notesEditorSchema.blockSchema,
  typeof notesEditorSchema.inlineContentSchema,
  typeof notesEditorSchema.styleSchema
>;
type PartialBlock = typeof notesEditorSchema.PartialBlock;

/** The slash menu's blocks: the schema's, without the emoji picker and its data. */
const SLASH_ITEMS = new Set([
  'heading',
  'heading_2',
  'heading_3',
  'bullet_list',
  'numbered_list',
  'check_list',
  'paragraph',
]);

/** Content is read on mount; the owner changes the key to start from other notes. */
export function DescriptionEditor({
  initialContent,
  onChange,
  onControls,
  placeholder = 'Part numbers, links, steps…',
  autoFocus = false,
}: {
  initialContent: NoteBlock[];
  onChange: (document: Record<string, unknown>[]) => void;
  /** Hands the owner this editor's controls while it is mounted, for the formatting bar. */
  onControls?: (controls: EditorControls | null) => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const theme = useResolvedTheme();
  const editor = useCreateBlockNote({
    schema: notesEditorSchema,
    extensions: [keepTappedCaret],
    initialContent: initialContent.length
      ? (initialContent as PartialBlock[])
      : [{ type: 'paragraph' }],
    trailingBlock: false,
    // Applied as the view mounts, which is a render after this one (below).
    autofocus: autoFocus ? 'end' : false,
    links: { isValidLink: (href) => safeHref(href) !== null },
    dictionary: { ...en, placeholders: { ...en.placeholders, default: placeholder } },
  });
  // On a phone the tracker covers the screen as a dialog, and menus portalled outside it could
  // not be touched.
  // The view waits a render for the element it is in, to know where to put them.
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const portalElements = useMemo(
    () =>
      root ? { default: root.closest<HTMLElement>('[role="dialog"]') ?? document.body } : null,
    [root],
  );

  const controls = useMemo(() => createControls(editor), [editor]);
  useEffect(() => {
    if (!onControls) return;
    onControls(controls);
    return () => onControls(null);
  }, [onControls, controls]);

  return (
    <div ref={setRoot} className="notes-editor">
      {portalElements && (
        <BlockNoteView
          editor={editor}
          theme={theme}
          // The formatting bar above the editor does this, for a finger and a mouse alike.
          formattingToolbar={false}
          sideMenu={false}
          slashMenu={false}
          filePanel={false}
          tableHandles={false}
          emojiPicker={false}
          portalElements={portalElements}
          onChange={() => onChange(editor.document as Record<string, unknown>[])}
          className="notes-editor-view"
        >
          <SuggestionMenuController
            triggerCharacter="/"
            getItems={async (query) =>
              filterSuggestionItems(
                getDefaultReactSlashMenuItems(editor).filter(
                  // Its type leaves the key out, which each item still has.
                  (item) => 'key' in item && SLASH_ITEMS.has(String(item.key)),
                ),
                query,
              )
            }
          />
        </BlockNoteView>
      )}
    </div>
  );
}

function createControls(editor: Editor): EditorControls {
  const listeners = new Set<() => void>();
  let state = readState(editor);

  function refresh() {
    const next = readState(editor);
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    for (const listener of listeners) listener();
  }

  function selectedBlocks() {
    return editor.getSelection()?.blocks ?? [editor.getTextCursorPosition().block];
  }

  return {
    getState: () => state,
    subscribe(listener) {
      if (listeners.size === 0) refresh();
      listeners.add(listener);
      const offChange = editor.onChange(refresh);
      const offSelection = editor.onSelectionChange(refresh);
      return () => {
        listeners.delete(listener);
        offChange?.();
        offSelection?.();
      };
    },
    toggleStyle(style) {
      editor.toggleStyles({ [style]: true });
      // Toggling with an empty selection only changes the stored marks, which fires no event.
      refresh();
    },
    toggleBlock(kind) {
      const blocks = selectedBlocks();
      const off = blocks.every((block) => block.type === kind);
      editor.transact(() => {
        for (const block of blocks) {
          editor.updateBlock(
            block,
            off
              ? { type: 'paragraph' }
              : kind === 'heading'
                ? { type: 'heading', props: { level: 3 } }
                : { type: kind },
          );
        }
      });
      refresh();
    },
    setLink(href) {
      editor.focus();
      const existing = editor.getLinkMarkAtPos(editor.prosemirrorState.selection.anchor);
      if (existing && editor.getSelectedText() === '') editor.editLink(href, existing.text);
      else editor.createLink(href, editor.getSelectedText() || href);
      refresh();
    },
    removeLink() {
      editor.focus();
      editor.deleteLink();
      refresh();
    },
    dismissMenu() {
      const menu = editor.getExtension(SuggestionMenu);
      if (!menu?.shown()) return false;
      menu.closeMenu();
      return true;
    },
    focus() {
      editor.focus();
    },
    indent() {
      if (editor.canNestBlock()) editor.nestBlock();
      refresh();
    },
    outdent() {
      if (editor.canUnnestBlock()) editor.unnestBlock();
      refresh();
    },
    undo() {
      // Only hold on to focus: taking it would raise a keyboard the user had put away.
      const focused = editor.isFocused();
      editor.undo();
      if (focused) editor.focus();
      refresh();
    },
    redo() {
      const focused = editor.isFocused();
      editor.redo();
      if (focused) editor.focus();
      refresh();
    },
  };
}

function readState(editor: Editor): FormattingState {
  const active: Partial<Record<TextStyle, unknown>> = editor.getActiveStyles();
  const history = editor.getExtension(HistoryExtension);
  return {
    styles: {
      bold: Boolean(active.bold),
      italic: Boolean(active.italic),
      underline: Boolean(active.underline),
      strike: Boolean(active.strike),
    },
    block: editor.getTextCursorPosition().block.type,
    link: editor.getSelectedLinkUrl() ?? null,
    canIndent: editor.canNestBlock(),
    canOutdent: editor.canUnnestBlock(),
    canUndo: history ? editor.canExec(history.undoCommand) : false,
    canRedo: history ? editor.canExec(history.redoCommand) : false,
  };
}

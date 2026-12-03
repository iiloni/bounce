/** Inline styles the formatting bar can toggle. */
export type TextStyle = 'bold' | 'italic' | 'underline' | 'strike';

/** Block types the formatting bar can switch between. */
export type BlockKind =
  | 'paragraph'
  | 'heading'
  | 'bulletListItem'
  | 'numberedListItem'
  | 'checkListItem';

export type FormattingState = {
  styles: Record<TextStyle, boolean>;
  /** The type of the block holding the cursor. */
  block: string;
  /** The address of the link the selection starts in. */
  link: string | null;
  canIndent: boolean;
  canOutdent: boolean;
  canUndo: boolean;
  canRedo: boolean;
};

/**
 * A small handle on a mounted editor, so controls outside it (the formatting bar) can format
 * text without importing BlockNote, which is lazy-loaded. Throw's, with links.
 */
export type EditorControls = {
  getState(): FormattingState;
  /** Calls the listener whenever `getState()` may have changed. */
  subscribe(listener: () => void): () => void;
  toggleStyle(style: TextStyle): void;
  /** Turns the selected blocks into `kind`, or back into paragraphs if they already are. */
  toggleBlock(kind: BlockKind): void;
  /**
   * Links the selection to `href`, or edits the link it is in. With nothing selected, the
   * address itself is inserted as the link's text.
   */
  setLink(href: string): void;
  /** Removes the link the selection is in, keeping its text. */
  removeLink(): void;
  /** Closes the editor's slash menu, and says whether it was open. */
  dismissMenu(): boolean;
  /** Gives the editor its focus back, after a field of the bar had it. */
  focus(): void;
  indent(): void;
  outdent(): void;
  undo(): void;
  redo(): void;
};

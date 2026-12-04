import {
  Bold,
  ChevronLeft,
  ChevronRight,
  Heading,
  Italic,
  Link,
  List,
  ListChecks,
  ListIndentDecrease,
  ListIndentIncrease,
  ListOrdered,
  type LucideIcon,
  Redo2,
  Strikethrough,
  Underline,
  Undo2,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  type FormEvent,
  type PointerEvent,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import type {
  BlockKind,
  EditorControls,
  FormattingState,
  TextStyle,
} from '@/components/DescriptionEditor/editorControls';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { haptics } from '@/lib/haptics';
import { springs } from '@/lib/motion';
import { linkHref } from '@/lib/notes';
import { cn } from '@/lib/utils';
import { useToolRowScroll } from './useToolRowScroll';

type Action = 'link' | 'indent' | 'outdent' | 'undo' | 'redo';
type Tool =
  | { label: string; icon: LucideIcon; style: TextStyle }
  | { label: string; icon: LucideIcon; block: BlockKind }
  | { label: string; icon: LucideIcon; action: Action };

const TOOLS: Tool[] = [
  { label: 'Bold', icon: Bold, style: 'bold' },
  { label: 'Italic', icon: Italic, style: 'italic' },
  { label: 'Underline', icon: Underline, style: 'underline' },
  { label: 'Strikethrough', icon: Strikethrough, style: 'strike' },
  { label: 'Link', icon: Link, action: 'link' },
  { label: 'Heading', icon: Heading, block: 'heading' },
  { label: 'Bulleted list', icon: List, block: 'bulletListItem' },
  { label: 'Numbered list', icon: ListOrdered, block: 'numberedListItem' },
  { label: 'Checklist', icon: ListChecks, block: 'checkListItem' },
  { label: 'Indent', icon: ListIndentIncrease, action: 'indent' },
  { label: 'Outdent', icon: ListIndentDecrease, action: 'outdent' },
  { label: 'Undo', icon: Undo2, action: 'undo' },
  { label: 'Redo', icon: Redo2, action: 'redo' },
];

const noSubscribe = () => () => {};
const noState = () => null;
const HOLD_MS = 500;

function isActive(tool: Tool, state: FormattingState | null, linking: boolean) {
  if (!state) return undefined;
  if ('style' in tool) return state.styles[tool.style];
  if ('block' in tool) return state.block === tool.block;
  if (tool.action === 'link') return linking || state.link !== null;
  return undefined;
}

function isEnabled(tool: Tool, state: FormattingState | null) {
  if (!state) return false;
  if (!('action' in tool)) return true;
  switch (tool.action) {
    case 'link':
      return true;
    case 'indent':
      return state.canIndent;
    case 'outdent':
      return state.canOutdent;
    case 'undo':
      return state.canUndo;
    case 'redo':
      return state.canRedo;
  }
}

/**
 * Throw's scrolling row of formatting buttons, for the editor that `controls` belongs to, with
 * a field for links. The buttons never take focus, so the keyboard stays up while formatting.
 * With a mouse the wheel scrolls it and arrows appear at whichever ends have more tools.
 */
export function FormattingBar({
  controls,
  className,
}: {
  controls: EditorControls | null;
  className?: string;
}) {
  const state = useSyncExternalStore(
    controls?.subscribe ?? noSubscribe,
    controls?.getState ?? noState,
  );
  const [linking, setLinking] = useState(false);

  const frame = useRef<HTMLDivElement>(null);
  const row = useRef<HTMLDivElement>(null);
  const { more, page } = useToolRowScroll(frame, row);

  function run(tool: Tool) {
    if (!controls) return;
    haptics.selection();
    if ('style' in tool) controls.toggleStyle(tool.style);
    else if ('block' in tool) controls.toggleBlock(tool.block);
    else if (tool.action === 'link') {
      // Closing it takes away the field that had the focus, and with it a phone's keyboard.
      if (linking) controls.focus();
      setLinking(!linking);
    } else controls[tool.action]();
  }

  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <div ref={frame} className="relative flex min-w-0 items-center">
        <div
          ref={row}
          role="toolbar"
          aria-label="Formatting"
          className="-mx-1 -my-1 flex min-w-0 flex-1 scroll-px-7 items-center gap-0.5 overflow-x-auto px-1 py-1 [--arrow-share:0] [mask-image:linear-gradient(to_right,transparent_calc(var(--fade-before,0px)*var(--arrow-share)),black_calc(var(--fade-before,0px)*(1+var(--arrow-share))),black_calc(100%-var(--fade-after,0px)*(1+var(--arrow-share))),transparent_calc(100%-var(--fade-after,0px)*var(--arrow-share)))] [scrollbar-width:none] any-pointer-fine:scroll-px-14 any-pointer-fine:[--arrow-share:0.85]"
        >
          {TOOLS.map((tool) => (
            <FormattingButton
              key={tool.label}
              tool={tool}
              active={isActive(tool, state, linking)}
              enabled={isEnabled(tool, state)}
              onPress={() => run(tool)}
            />
          ))}
        </div>
        <ScrollArrow direction={-1} visible={more.before} onPress={page} />
        <ScrollArrow direction={1} visible={more.after} onPress={page} />
      </div>
      {linking && controls && (
        <LinkField
          controls={controls}
          current={state?.link ?? null}
          onClose={() => setLinking(false)}
        />
      )}
    </div>
  );
}

/** The address of a link: the selected text becomes the link, or the address itself does. */
function LinkField({
  controls,
  current,
  onClose,
}: {
  controls: EditorControls;
  current: string | null;
  onClose: () => void;
}) {
  const [value, setValue] = useState(current ?? '');
  const [error, setError] = useState(false);
  const errorId = useId();

  function submit(event: FormEvent) {
    event.preventDefault();
    const href = linkHref(value);
    if (!href) {
      setError(true);
      return;
    }
    haptics.selection();
    controls.setLink(href);
    onClose();
  }

  function cancel() {
    onClose();
    controls.focus();
  }

  return (
    <form
      // A bare `example.com` is an address here, which the browser's own check would refuse.
      noValidate
      onSubmit={submit}
      className="flex flex-wrap items-start gap-2"
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        // Escape closes the field, not the tracker's pane.
        event.stopPropagation();
        cancel();
      }}
    >
      <div className="flex min-w-48 flex-1 flex-col gap-1">
        <Input
          autoFocus
          type="url"
          inputMode="url"
          aria-label="Link address"
          placeholder="example.com/filter"
          value={value}
          aria-invalid={error || undefined}
          aria-describedby={error ? errorId : undefined}
          onChange={(event) => {
            setValue(event.target.value);
            setError(false);
          }}
        />
        {error && (
          <p id={errorId} className="text-destructive text-xs">
            Enter a web, mail or phone address.
          </p>
        )}
      </div>
      <Button type="submit">{current ? 'Update' : 'Add link'}</Button>
      {current && (
        <Button
          type="button"
          variant="ghost"
          onClick={() => {
            haptics.selection();
            controls.removeLink();
            onClose();
          }}
        >
          Remove
        </Button>
      )}
    </form>
  );
}

/**
 * For a mouse only: a finger drags the row, and Tab scrolls to the tool it lands on, which
 * is why the arrows stay out of the tab order and the accessibility tree.
 */
function ScrollArrow({
  direction,
  visible,
  onPress,
}: {
  direction: -1 | 1;
  visible: boolean;
  onPress: (direction: -1 | 1) => void;
}) {
  const Icon = direction < 0 ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      aria-hidden
      tabIndex={-1}
      data-scroll-arrow={direction < 0 ? 'before' : 'after'}
      onPointerDown={(event) => event.preventDefault()}
      onClick={() => onPress(direction)}
      className={cn(
        'absolute inset-y-0 hidden w-6 items-center justify-center text-foreground/60 transition-opacity duration-150 hover:text-foreground any-pointer-fine:flex',
        direction < 0 ? '-left-1' : '-right-1',
        visible ? 'opacity-100' : 'pointer-events-none opacity-0',
      )}
    >
      <Icon className="size-4" aria-hidden />
    </button>
  );
}

function FormattingButton({
  tool,
  active,
  enabled,
  onPress,
}: {
  tool: Tool;
  active: boolean | undefined;
  enabled: boolean;
  onPress: () => void;
}) {
  const Icon = tool.icon;
  const [open, setOpen] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const start = useRef({ x: 0, y: 0 });
  const held = useRef(false);

  function stopHold() {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    setOpen(false);
  }

  useEffect(() => () => window.clearTimeout(timer.current), []);

  function pointerDown(event: PointerEvent<HTMLButtonElement>) {
    // Keeps focus (and the keyboard) in the editor.
    event.preventDefault();
    held.current = false;
    if (event.pointerType !== 'touch' || !enabled) return;
    start.current = { x: event.clientX, y: event.clientY };
    timer.current = window.setTimeout(() => {
      held.current = true;
      setOpen(true);
    }, HOLD_MS);
  }

  function pointerMove(event: PointerEvent<HTMLButtonElement>) {
    if (
      timer.current !== undefined &&
      Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > 10
    ) {
      stopHold();
    }
  }

  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <motion.button
          type="button"
          aria-label={tool.label}
          aria-pressed={active}
          disabled={!enabled}
          onPointerDown={pointerDown}
          onPointerMove={pointerMove}
          onPointerUp={stopHold}
          onPointerCancel={stopHold}
          onPointerLeave={stopHold}
          onContextMenu={(event) => event.preventDefault()}
          onClick={(event) => {
            if (held.current && event.detail !== 0) {
              event.preventDefault();
              held.current = false;
              return;
            }
            onPress();
          }}
          whileTap={{ scale: 0.86 }}
          transition={springs.snappy}
          className={cn(
            'flex size-11 shrink-0 items-center justify-center rounded-xl outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-ring/70 disabled:opacity-35',
            active ? 'bg-foreground/[0.12] text-foreground' : 'text-foreground/75',
          )}
        >
          <Icon className="size-[18px]" strokeWidth={active ? 2.5 : 2} aria-hidden />
        </motion.button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={8}>
        {tool.label}
      </TooltipContent>
    </Tooltip>
  );
}

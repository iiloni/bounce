import type { CalendarDate } from '@bounce/shared';
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CornerDownLeft,
  Gauge,
  type LucideIcon,
  Tags,
  Timer,
} from 'lucide-react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { StepDots } from '@/components/StepDots/StepDots';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useBackHandler } from '@/lib/backButton';
import { haptics } from '@/lib/haptics';
import { springs } from '@/lib/motion';
import { useTags } from '@/lib/tags';
import { trackerFormDock } from '@/lib/trackerFormDock';
import { createTracker } from '@/lib/trackers';
import { openTrackerId, otherDialogOpen } from '@/lib/trackerView';
import { holdUpdateReload } from '@/lib/useUpdateReloadBlocked';
import { cn } from '@/lib/utils';
import {
  EffortFields,
  effortSummary,
  LastDoneField,
  ScheduleFields,
  TagFields,
  TimingFields,
  TimingHelpToggle,
  tagSummary,
  timingSummary,
} from './TrackerFields';
import { draftColor, TrackerPreview } from './TrackerPreview';
import {
  fieldsOf,
  newDraft,
  type ScheduleDraft,
  scheduleOf,
  type TrackerDraft,
  wrongPart,
} from './trackerDraft';

/**
 * Making a tracker asks one thing at a time: what, how often, and when it was last done, which
 * is enough to make it. The details after that are all optional.
 */
const STEPS = [
  { question: 'What needs doing?', hint: 'Something that comes round again, like the bed sheets.' },
  { question: 'How often?', hint: null },
  { question: 'When did you last do it?', hint: null },
  { question: 'Details', hint: 'All optional, and you can change them later.' },
] as const;
const NAME = 0;
const SCHEDULE = 1;
const LAST_DONE = 2;
const DETAILS = 3;
/** The steps a tracker needs, which the progress counts. */
const NEEDED = 3;
/**
 * How long Create waits on a step that was just moved to: it is where Next was, so a double tap
 * on Next would otherwise make the tracker from a step that was never seen.
 */
const STEP_SETTLE_MS = 400;

/** One group of the optional details, open one at a time, as the tracker's view opens them. */
export type DetailSection = 'tags' | 'effort' | 'timing';

const SECTIONS: { id: DetailSection; title: string; icon: LucideIcon }[] = [
  { id: 'tags', title: 'Tags', icon: Tags },
  { id: 'effort', title: 'Duration & energy', icon: Timer },
  { id: 'timing', title: 'Timing & Severity', icon: Gauge },
];

/**
 * The details a schedule has. Timing & Severity only shapes how a tracker comes due, so a tracker
 * with no schedule has none; its draft keeps the defaults for a schedule given later.
 */
function sectionsFor(mode: ScheduleDraft['mode']) {
  return mode === 'none' ? SECTIONS.filter(({ id }) => id !== 'timing') : SECTIONS;
}

/** Where a form was left, so leaving it unsaved can be undone (`TrackerFormPage`). */
export interface FormSnapshot {
  draft: TrackerDraft;
  step: number;
  section: DetailSection | null;
}

/**
 * The new tracker form. Only a name and a schedule are needed; the rest has the spec's
 * defaults. It goes one step at a time beside a preview of the tracker it makes. A tracker is
 * changed in its view instead, a group of these fields at a time (`TrackerSectionForm`).
 */
export function TrackerForm({
  today,
  nameRef,
  onDone,
  onCancel,
  initial,
  latest,
  actions = 'inline',
}: {
  today: CalendarDate;
  nameRef?: RefObject<HTMLInputElement | null>;
  /** After it was saved, with the tracker's id. */
  onDone: (id: string) => void;
  /** The way out without saving. */
  onCancel?: () => void;
  /** Where a form left unsaved was, to carry on from. */
  initial?: FormSnapshot;
  /** Kept up to date with where the form is, and cleared once it is saved. */
  latest?: RefObject<FormSnapshot | null>;
  /** Below the step, or in the phone's dock (`lib/trackerFormDock.ts`). */
  actions?: 'inline' | 'dock';
}) {
  const ids = useId();
  const formId = `${ids}-form`;
  const { tags } = useTags();
  const [blank] = useState(() => JSON.stringify(newDraft(today)));
  const [draft, setDraft] = useState(() => initial?.draft ?? newDraft(today));
  const set = <K extends keyof TrackerDraft>(field: K, value: TrackerDraft[K]) =>
    setDraft((previous) => ({ ...previous, [field]: value }));
  const setSchedule = (changes: Partial<ScheduleDraft>) =>
    setDraft((previous) => ({ ...previous, schedule: { ...previous.schedule, ...changes } }));
  // Saved, it is no longer holding anything while its page leaves.
  const [saved, setSaved] = useState(false);
  const dirty = !saved && JSON.stringify(draft) !== blank;
  useEffect(() => (dirty ? holdUpdateReload() : undefined), [dirty]);

  const [step, setStep] = useState(initial?.step ?? NAME);
  const [section, setSection] = useState<DetailSection | null>(initial?.section ?? 'tags');
  if (latest) latest.current = dirty ? { draft, step, section } : null;
  const [forward, setForward] = useState(true);
  // A step that was moved to takes focus; the first one leaves it to the page.
  const moved = useRef(false);
  const [settled, setSettled] = useState(true);
  function goTo(next: number) {
    if (next === step) return;
    haptics.selection();
    moved.current = true;
    setSettled(false);
    setForward(next > step);
    setStep(next);
  }
  useEffect(() => {
    if (settled) return;
    const timer = setTimeout(() => setSettled(true), STEP_SETTLE_MS);
    return () => clearTimeout(timer);
  }, [settled]);
  const creating = step >= LAST_DONE;
  const back = () => goTo(step === DETAILS ? LAST_DONE : step - 1);
  useBackHandler(step > NAME, back);
  const openDetails = (open: DetailSection) => {
    setSection(open);
    goTo(DETAILS);
  };

  // Escape goes back a step, as Android's back gesture does, and from the first leaves the form.
  // Not while something over the form, such as the new tag sheet or an open tracker, has it.
  const onEscape = useRef<() => void>(() => {});
  onEscape.current = () => (step > NAME ? back() : onCancel?.());
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      if (otherDialogOpen() || openTrackerId.get() !== null) return;
      event.preventDefault();
      onEscape.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  const [help, setHelp] = useState(false);
  // Something wrong that was out of sight is pointed out once it is shown.
  const form = useRef<HTMLFormElement>(null);
  const reporting = useRef(false);
  const reportOnceShown = () => {
    const shown = form.current;
    if (!reporting.current || !shown || shown.checkValidity()) return;
    reporting.current = false;
    shown.reportValidity();
  };
  useEffect(reportOnceShown);

  // The page stays a moment after saving, while it leaves; a second press must not save again.
  const saving = useRef(false);
  // Ctrl or Cmd+Enter makes the tracker from any step, with the defaults for the rest.
  const now = useRef(false);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const createNow = now.current;
    now.current = false;
    if (saving.current) return;
    if (creating && !settled && !createNow) return;
    if (!event.currentTarget.reportValidity()) return;
    if (step < LAST_DONE && !createNow) return goTo(step + 1);
    const fields = fieldsOf(draft);
    const schedule = scheduleOf(draft.schedule, today);
    if (!fields || !schedule) {
      const wrong = wrongPart(draft, today);
      if (wrong === 'timing' || wrong === 'effort') {
        setSection(wrong);
        setHelp(false);
      }
      goTo(wrong === 'name' ? NAME : wrong === 'schedule' ? SCHEDULE : DETAILS);
      reporting.current = true;
      return;
    }
    saving.current = true;
    haptics.success();
    setSaved(true);
    if (latest) latest.current = null;
    const lastDone =
      draft.lastDone === 'today' ? today : draft.lastDone === 'past' ? draft.lastDoneOn : null;
    onDone(createTracker({ ...schedule, ...fields, name: fields.name! }, lastDone, draft.tagIds));
  }

  // On a phone the dock carries the way back and on, in reach of a thumb.
  const backRef = useRef(back);
  backRef.current = step === NAME ? (onCancel ?? (() => {})) : back;
  useLayoutEffect(() => {
    if (actions !== 'dock') return;
    trackerFormDock.set({
      form: formId,
      step,
      needed: NEEDED,
      creates: creating,
      waiting: creating && !settled,
      first: step === NAME,
      back: () => backRef.current(),
    });
  }, [actions, formId, step, creating, settled]);
  useLayoutEffect(
    () => (actions === 'dock' ? () => trackerFormDock.set(null) : undefined),
    [actions],
  );

  const setSecondary = (id: string, present: boolean) =>
    setDraft((previous) => ({
      ...previous,
      tagIds: present
        ? [...previous.tagIds.filter((each) => each !== id), id]
        : previous.tagIds.filter((each) => each !== id),
    }));
  const summaries: Record<DetailSection, string | null> = {
    tags: tagSummary(draft, tags),
    effort: effortSummary(draft),
    timing: timingSummary(draft),
  };
  const sectionFields: Record<DetailSection, ReactNode> = {
    tags: (
      <div className="flex flex-col gap-4">
        <TagFields
          primaryTagId={draft.primaryTagId}
          secondaryTagIds={draft.tagIds}
          onPrimaryChange={(id) => set('primaryTagId', id)}
          onSecondaryChange={setSecondary}
        />
      </div>
    ),
    effort: <EffortFields id={ids} draft={draft} set={set} />,
    timing: (
      <TimingFields
        id={ids}
        draft={draft}
        set={set}
        onScheduleChange={setSchedule}
        calendar={draft.schedule.mode === 'fixed_calendar'}
        help={help}
        onHelpEnd={() => setHelp(false)}
      />
    ),
  };

  const color = draftColor(draft, tags);
  const { question: asked, hint } = STEPS[step]!;
  // A usage tracker counts its uses from its last Bounce: when it was replaced, cleaned or serviced.
  const question =
    step === LAST_DONE && draft.schedule.mode === 'usage' ? 'When did you last bounce it?' : asked;
  return (
    <form
      id={formId}
      ref={form}
      aria-label="New tracker"
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || !(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        now.current = true;
        event.currentTarget.requestSubmit();
      }}
      data-color={color ?? undefined}
      // Its chosen options wear the color of the tag it is given, as the tracker's view does.
      className={cn('@container flex flex-col pb-1', color && 'chosen-tint')}
    >
      {actions === 'dock' && (
        // Enter moves on from a field, as the dock's button does.
        <button type="submit" hidden tabIndex={-1} aria-hidden />
      )}
      <div className="grid items-start gap-5 @3xl:grid-cols-[minmax(0,1fr)_minmax(0,19rem)] @3xl:gap-x-12">
        <div
          className={cn(
            'flex flex-col gap-2 @3xl:sticky @3xl:top-24 @3xl:col-start-2 @3xl:row-start-1',
            // On a phone the name is the whole card while it is being typed.
            step === NAME && 'hidden @3xl:flex',
          )}
        >
          <p aria-hidden className="hidden text-muted-foreground text-xs @3xl:block">
            Preview
          </p>
          <TrackerPreview draft={draft} tags={tags} today={today} />
        </div>
        <div className="flex min-w-0 flex-col gap-6 @3xl:col-start-1 @3xl:row-start-1">
          <StepSlide step={step} forward={forward} onShown={reportOnceShown}>
            <div className="flex flex-col gap-1">
              <StepHeading focus={moved}>
                <span className="sr-only">
                  {step < NEEDED ? `Step ${step + 1} of ${NEEDED}:` : 'Optional:'}
                </span>{' '}
                {question}
              </StepHeading>
              {hint && <p className="text-muted-foreground text-sm">{hint}</p>}
            </div>
            {step === NAME && (
              // biome-ignore lint/a11y/noLabelWithoutControl: the control is its child.
              <label className="flex flex-col">
                <span className="sr-only">Name</span>
                <Input
                  ref={nameRef}
                  required
                  pattern=".*\S.*"
                  value={draft.name}
                  maxLength={200}
                  enterKeyHint="next"
                  autoComplete="off"
                  className="h-14 rounded-xl px-4 font-medium text-lg md:text-lg"
                  onChange={(event) => set('name', event.target.value)}
                />
              </label>
            )}
            {step === SCHEDULE && (
              <ScheduleFields
                id={ids}
                draft={draft.schedule}
                today={today}
                onChange={setSchedule}
                hideLegend
              />
            )}
            {step === LAST_DONE && (
              <>
                <LastDoneField
                  id={ids}
                  value={draft.lastDone}
                  date={draft.lastDoneOn}
                  today={today}
                  onChange={(lastDone) => set('lastDone', lastDone)}
                  onDateChange={(date) => set('lastDoneOn', date)}
                  scheduled={draft.schedule.mode !== 'none'}
                  counted={draft.schedule.mode === 'usage'}
                />
                <DetailShortcuts
                  sections={sectionsFor(draft.schedule.mode)}
                  summaries={summaries}
                  onOpen={openDetails}
                />
              </>
            )}
            {step === DETAILS && (
              <div className="flex flex-col gap-2">
                {sectionsFor(draft.schedule.mode).map(({ id, title, icon }) => (
                  <DetailPanel
                    key={id}
                    id={`${ids}-${id}`}
                    title={title}
                    icon={icon}
                    summary={summaries[id]}
                    open={section === id}
                    onToggle={() => setSection(section === id ? null : id)}
                    after={
                      id === 'timing' &&
                      section === 'timing' && (
                        <TimingHelpToggle shown={help} onChange={setHelp} className="mr-1" />
                      )
                    }
                  >
                    {sectionFields[id]}
                  </DetailPanel>
                ))}
              </div>
            )}
          </StepSlide>
          {actions === 'inline' && (
            <InlineActions
              step={step}
              creating={creating}
              waiting={creating && !settled}
              onBack={step === NAME ? onCancel : back}
            />
          )}
        </div>
      </div>
    </form>
  );
}

/** The way back and on below the step, where the form has no dock to carry them. */
function InlineActions({
  step,
  creating,
  waiting,
  onBack,
}: {
  step: number;
  creating: boolean;
  waiting: boolean;
  onBack?: () => void;
}) {
  return (
    <div className="flex items-center gap-2">
      <StepDots step={step} steps={NEEDED} className="mr-auto" />
      {onBack && (
        <Button type="button" variant="ghost" className="h-11 px-4" onClick={onBack}>
          {step !== NAME && <ChevronLeft aria-hidden />}
          {step === NAME ? 'Cancel' : 'Back'}
        </Button>
      )}
      <Button type="submit" className="h-11 min-w-32 px-5" disabled={waiting}>
        {creating ? (
          <>
            <Check aria-hidden />
            Create tracker
          </>
        ) : (
          <>
            Next
            <ChevronRight aria-hidden />
          </>
        )}
        {/* Enter moves on too, which a keyboard is told. */}
        <kbd
          aria-hidden
          className="ml-1 hidden rounded bg-brand-foreground/15 px-1 py-0.5 [@media(pointer:fine)]:inline-flex"
        >
          <CornerDownLeft className="size-3" />
        </kbd>
      </Button>
    </div>
  );
}

/**
 * The optional details, offered under Last Done as a row of quiet pills, each opening its own
 * group, with what it holds once something is set.
 */
function DetailShortcuts({
  sections,
  summaries,
  onOpen,
}: {
  sections: typeof SECTIONS;
  summaries: Record<DetailSection, string | null>;
  onOpen: (section: DetailSection) => void;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className="text-muted-foreground text-xs">
        Add details, if you like
      </h3>
      <div className="flex flex-wrap gap-1.5">
        {sections.map(({ id: section, title, icon: Icon }) => (
          <button
            key={section}
            type="button"
            onClick={() => onOpen(section)}
            className="flex min-h-11 items-center gap-2 rounded-xl bg-foreground/[0.05] px-3 text-sm outline-none transition-colors hover:bg-foreground/[0.08] focus-visible:ring-2 focus-visible:ring-ring/70"
          >
            <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            {title}
            {summaries[section] && (
              <span className="max-w-32 truncate text-muted-foreground">
                · {summaries[section]}
              </span>
            )}
          </button>
        ))}
      </div>
    </section>
  );
}

/** One group of the details, folded to a line of what it holds until it is opened. */
function DetailPanel({
  id,
  title,
  icon: Icon,
  summary,
  open,
  onToggle,
  after,
  children,
}: {
  id: string;
  title: string;
  icon: LucideIcon;
  summary: string | null;
  open: boolean;
  onToggle: () => void;
  after?: ReactNode;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  return (
    <section
      aria-label={title}
      className={cn(
        'flex flex-col rounded-2xl transition-colors duration-200',
        open ? 'bg-foreground/[0.04]' : 'bg-foreground/[0.025]',
      )}
    >
      <div className="flex items-center">
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => {
            haptics.toggle();
            onToggle();
          }}
          className="flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-2xl px-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset"
        >
          <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1">
            <span className="block font-medium text-sm">{title}</span>
            <span className="block truncate text-muted-foreground text-xs">
              {summary ?? (title === 'Timing & Severity' ? 'Defaults' : 'Not set')}
            </span>
          </span>
          <ChevronDown
            aria-hidden
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform duration-200',
              open && 'rotate-180',
            )}
          />
        </button>
        {after}
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={id}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={reduced ? { duration: 0 } : springs.pane}
            className="overflow-hidden"
          >
            <div className="flex flex-col gap-4 px-3 pt-1 pb-4">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}

/** A step slides in the way the form is going, and fades alone with reduced motion. */
function StepSlide({
  step,
  forward,
  onShown,
  children,
}: {
  step: number;
  forward: boolean;
  /** Once a step's fields are in the page, after the last one has gone. */
  onShown: () => void;
  children: ReactNode;
}) {
  const reduced = useReducedMotion();
  const offset = reduced ? 0 : forward ? 24 : -24;
  return (
    <AnimatePresence mode="wait" initial={false}>
      <motion.div
        key={step}
        className="flex flex-col gap-5"
        initial={{ opacity: 0, x: offset }}
        animate={{ opacity: 1, x: 0 }}
        exit={{ opacity: 0, x: -offset }}
        transition={{ duration: reduced ? 0.12 : 0.18, ease: 'easeOut' }}
      >
        {children}
        <OnMount run={onShown} />
      </motion.div>
    </AnimatePresence>
  );
}

function OnMount({ run }: { run: () => void }) {
  const ref = useRef(run);
  ref.current = run;
  useEffect(() => ref.current(), []);
  return null;
}

/** The step's question, which takes focus when the form moves to it, so it is read out. */
function StepHeading({ focus, children }: { focus: RefObject<boolean>; children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const heading = ref.current;
    if (focus.current) heading?.focus({ preventScroll: true });
  }, [focus]);
  return (
    <h2
      ref={ref}
      tabIndex={-1}
      className="font-display font-semibold text-2xl tracking-[-0.01em] outline-none"
    >
      {children}
    </h2>
  );
}

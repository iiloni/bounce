import type { Priority } from '@bounce/shared';
import {
  animate,
  type MotionValue,
  motion,
  type Transition,
  useMotionValue,
  useReducedMotion,
  useTransform,
} from 'motion/react';
import { memo, useEffect, useRef, useState } from 'react';
import {
  DUE_LINE,
  LEAD_THICKNESS_PX,
  leadStrength,
  METER_HEIGHT_PX,
  type MeterState,
  markerOf,
  meterFollow,
  meterPhrase,
  resetMotion,
  severityTone,
  TRACK_HEIGHT_PX,
} from '@/lib/meter';
import type { Emphasis } from '@/lib/pulse';
import { cn } from '@/lib/utils';

export interface DueLineMeterProps extends MeterState {
  /** Softens or strengthens how the severity side reads. Never shown or named. */
  priority: Priority;
  /**
   * True from a completion that satisfied an occurrence until the card moves on. Its start plays
   * the reset; a change of state without it is simply followed.
   */
  resetting?: boolean;
  className?: string;
}

/** Which reset step is running, on the meter's `data-reset`, for tests that watch it. */
type ResetStep = 'retract' | 'refill' | 'settle' | 'crossfade';

/**
 * The due-line meter that Pulse, the catalog and tracker detail share (docs/spec.md, The
 * indicator): a rounded track with the due line at the same x on every card, the lead fill
 * before it and the severity fill after it. It reads only the engine's `lead`, `severity` and
 * `status`, and the tracker's priority for how loud the severity side is.
 */
export const DueLineMeter = memo(function DueLineMeter({ className, ...props }: DueLineMeterProps) {
  const reduced = useReducedMotion() ?? false;
  return (
    <div
      role="img"
      aria-label={meterPhrase(props)}
      data-meter
      data-status={props.status}
      className={cn('relative w-full', className)}
      style={{ height: METER_HEIGHT_PX }}
    >
      {reduced ? <StillMeter {...props} /> : <SpringMeter {...props} />}
    </div>
  );
});

type Values = Omit<DueLineMeterProps, 'className'>;

const tones: Record<Emphasis, string> = {
  calm: 'bg-severity-calm',
  raised: 'bg-severity-raised',
  severe: 'bg-severity-severe',
};

type Amount = number | MotionValue<number>;

/** The lead's inset at the track's start, so its rounded end sits concentric in the track's. */
const LEAD_INSET_PX = (TRACK_HEIGHT_PX - LEAD_THICKNESS_PX) / 2;

/** How far each fill is slid out of its side of the track, from how much of it shows. */
const leadOffset = (lead: number) => `${(1 - lead) * 100}%`;
const severityOffset = (severity: number) => `${(severity - 1) * 100}%`;

/**
 * A fill's offset. Fills slide in and out of their side of the track rather than scale, so their
 * rounded ends keep their shape at every length, and the movement stays a transform.
 */
function useSlide(amount: Amount, offset: (value: number) => string) {
  const idle = useMotionValue(0);
  const slid = useTransform(typeof amount === 'number' ? idle : amount, offset);
  return typeof amount === 'number' ? offset(amount) : slid;
}

/** The meter as drawn, from numbers or from the motion values that animate them. */
function MeterBody({
  status,
  tone,
  lead,
  strong,
  severity,
}: {
  status: DueLineMeterProps['status'];
  tone: Emphasis;
  lead: Amount;
  strong: Amount;
  severity: Amount;
}) {
  if (status === 'neverLogged') {
    return (
      <span
        data-meter-track="dashed"
        className="absolute inset-x-0 top-1/2 -translate-y-1/2 rounded-full border border-muted-foreground border-dashed"
        style={{ height: TRACK_HEIGHT_PX }}
      />
    );
  }
  const marker = markerOf(status);
  const dueLine = `${DUE_LINE * 100}%`;
  return (
    <>
      <Track tone={tone} lead={lead} strong={strong} severity={severity} dueLine={dueLine} />
      <span
        data-due-line
        className="absolute inset-y-0 w-px -translate-x-1/2 bg-muted-foreground"
        style={{ left: dueLine }}
      />
      {marker && <Marker kind={marker} left={dueLine} />}
    </>
  );
}

/** The rounded track, with the lead fill on its side of the due line and the severity on the other. */
function Track({
  tone,
  lead,
  strong,
  severity,
  dueLine,
}: {
  tone: Emphasis;
  lead: Amount;
  strong: Amount;
  severity: Amount;
  dueLine: string;
}) {
  const leadX = useSlide(lead, leadOffset);
  const severityX = useSlide(severity, severityOffset);
  return (
    <div
      data-meter-track="contained"
      className="absolute inset-x-0 top-1/2 -translate-y-1/2 overflow-hidden rounded-full bg-meter-track"
      style={{ height: TRACK_HEIGHT_PX }}
    >
      {/* Each side clips its fill at the due line, and a refill's overshoot at the track's start. */}
      <div
        className="absolute inset-y-0 overflow-hidden"
        style={{ left: LEAD_INSET_PX, width: `calc(${dueLine} - ${LEAD_INSET_PX}px)` }}
      >
        <motion.div
          data-meter-lead
          className="absolute inset-x-0 top-1/2 overflow-hidden rounded-full"
          style={{ height: LEAD_THICKNESS_PX, marginTop: -LEAD_THICKNESS_PX / 2, x: leadX }}
        >
          <span data-meter-lead-faint className="absolute inset-0 bg-meter-lead-faint" />
          <motion.span
            data-meter-lead-full
            className="absolute inset-0 bg-meter-lead"
            style={{ opacity: strong }}
          />
        </motion.div>
      </div>
      <div
        data-meter-severity-side
        className="absolute inset-y-0 right-0 overflow-hidden"
        style={{ left: dueLine }}
      >
        <motion.div
          data-meter-severity
          data-tone={tone}
          className={cn('absolute inset-0 rounded-full', tones[tone])}
          style={{ x: severityX }}
        />
      </div>
    </div>
  );
}

/** Due today's diamond and a miss's crossed circle, centred on the due line. */
function Marker({ kind, left }: { kind: 'diamond' | 'crossedCircle'; left: string }) {
  const size = METER_HEIGHT_PX;
  return (
    <svg
      data-marker={kind}
      aria-hidden
      viewBox="0 0 12 12"
      width={size}
      height={size}
      className="absolute top-0 -translate-x-1/2 overflow-visible text-foreground"
      style={{ left }}
    >
      {kind === 'diamond' ? (
        <path d="M6 0.5 11.5 6 6 11.5 0.5 6Z" fill="currentColor" />
      ) : (
        <>
          <circle
            cx="6"
            cy="6"
            r="5.25"
            fill="var(--meter-surface, var(--card))"
            stroke="currentColor"
            strokeWidth="1.5"
          />
          <path d="M2.3 9.7 9.7 2.3" stroke="currentColor" strokeWidth="1.5" />
        </>
      )}
    </svg>
  );
}

/** The severity side's tone, kept while it retracts to nothing, so it does not change color. */
function useHeldTone(severity: number, priority: Priority) {
  const held = useRef<Emphasis>('calm');
  if (severity > 0) held.current = severityTone(severity, priority);
  return held.current;
}

function SpringMeter({ status, lead, severity, priority, resetting = false }: Values) {
  const tone = useHeldTone(severity, priority);
  const strong = leadStrength(status);
  const leadValue = useMotionValue(lead);
  const strongValue = useMotionValue(strong);
  const severityValue = useMotionValue(severity);
  const root = useRef<HTMLDivElement>(null);
  const latest = useRef({ lead, strong, severity });
  latest.current = { lead, strong, severity };
  /** A running reset, which a change of state waits for. */
  const playing = useRef<{ cancelled: boolean } | null>(null);

  const wasResetting = useRef(resetting);
  useEffect(() => {
    const started = resetting && !wasResetting.current;
    wasResetting.current = resetting;
    if (!started) return;
    if (playing.current) playing.current.cancelled = true;
    const run = { cancelled: false };
    playing.current = run;
    // A change of state that came first may have set the lead moving: it waits for the retract.
    leadValue.stop();
    strongValue.stop();
    const step = (name: ResetStep | null) => markStep(root.current, name);
    // Each step starts once the one before has landed, rather than when its spring is at rest.
    (async () => {
      if (severityValue.get() > 0) {
        step('retract');
        animate(severityValue, 0, resetMotion.retract);
        await landed(resetMotion.retract);
        if (run.cancelled) return;
      }
      step('refill');
      strongValue.set(1);
      const refill = animate(leadValue, 1, resetMotion.refill);
      await landed(resetMotion.refill);
      if (run.cancelled) return;
      step('settle');
      await Promise.all([animate(strongValue, latest.current.strong, resetMotion.settle), refill]);
      if (run.cancelled) return;
      playing.current = null;
      step(null);
      const target = latest.current;
      follow(leadValue, target.lead, meterFollow);
      follow(strongValue, target.strong, resetMotion.settle);
      follow(severityValue, target.severity, meterFollow);
    })();
  }, [resetting, leadValue, strongValue, severityValue]);

  // After the reset's effect, which must claim a change that comes with its start.
  useEffect(() => {
    if (playing.current) return;
    follow(leadValue, lead, meterFollow);
    follow(strongValue, strong, resetMotion.settle);
    follow(severityValue, severity, meterFollow);
  }, [lead, strong, severity, leadValue, strongValue, severityValue]);

  useEffect(
    () => () => {
      if (playing.current) playing.current.cancelled = true;
    },
    [],
  );

  return (
    <div ref={root} className="absolute inset-0">
      <MeterBody
        status={status}
        tone={tone}
        lead={leadValue}
        strong={strongValue}
        severity={severityValue}
      />
    </div>
  );
}

/** Waits until a spring has visually reached its target. */
const landed = ({ visualDuration }: { visualDuration: number }) =>
  new Promise((resolve) => setTimeout(resolve, visualDuration * 1000));

/** Animates a value to `to`, unless it is there already, as every value is on mount. */
function follow(value: MotionValue<number>, to: number, transition: Transition) {
  if (value.get() !== to || value.isAnimating()) animate(value, to, transition);
}

interface Snapshot {
  status: DueLineMeterProps['status'];
  tone: Emphasis;
  lead: number;
  strong: number;
  severity: number;
}

const sameSnapshot = (a: Snapshot, b: Snapshot) =>
  a.status === b.status &&
  a.tone === b.tone &&
  a.lead === b.lead &&
  a.strong === b.strong &&
  a.severity === b.severity;

/**
 * With reduced motion the meter jumps to each state, and a reset is a short crossfade from the
 * meter as it was to the meter as it is.
 */
function StillMeter({ status, lead, severity, priority, resetting = false }: Values) {
  const now: Snapshot = {
    status,
    tone: severityTone(severity, priority),
    lead,
    strong: leadStrength(status),
    severity,
  };
  const [shown, setShown] = useState(now);
  const [fade, setFade] = useState<{ id: number; from: Snapshot } | null>(null);
  if (!sameSnapshot(shown, now)) {
    setShown(now);
    if (resetting) setFade({ id: (fade?.id ?? 0) + 1, from: shown });
  }
  const root = useRef<HTMLDivElement>(null);
  const fading = fade !== null;
  useEffect(() => markStep(root.current, fading ? 'crossfade' : null), [fading]);
  const { crossfade } = resetMotion;
  return (
    <div ref={root} className="absolute inset-0">
      <motion.div
        key={fade?.id ?? 0}
        className="absolute inset-0"
        initial={fade ? { opacity: 0 } : false}
        animate={{ opacity: 1 }}
        transition={crossfade}
      >
        <MeterBody {...now} />
      </motion.div>
      {fade && (
        <motion.div
          key={`from-${fade.id}`}
          data-meter-fading
          className="absolute inset-0"
          initial={{ opacity: 1 }}
          animate={{ opacity: 0 }}
          transition={crossfade}
          onAnimationComplete={() =>
            setFade((current) => (current?.id === fade.id ? null : current))
          }
        >
          <MeterBody {...fade.from} />
        </motion.div>
      )}
    </div>
  );
}

/** Puts the running reset step on the meter, as `data-reset`. */
function markStep(body: HTMLElement | null, step: ResetStep | null) {
  const meter = body?.parentElement;
  if (!meter) return;
  if (step) meter.dataset.reset = step;
  else delete meter.dataset.reset;
}

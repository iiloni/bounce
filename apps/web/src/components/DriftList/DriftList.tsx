import { ChevronRight } from 'lucide-react';
import type { Insights } from '@/lib/insights';
import { averageDriftPhrase, averageDriftText, completionCount } from '@/lib/insights';

export interface DriftListProps {
  drift: Insights['drift'];
  onSelectTracker: (trackerId: string) => void;
}

/** How far the dot may stand from the due line, as a share of half the width. */
const REACH = 0.9;
/** The smallest scale, so that a home whose drift is all small does not look far off. */
const MIN_SCALE_DAYS = 3;

/**
 * Trackers by average drift, latest first: each its name, its average in words and the
 * completions behind it, over a lollipop from the due line, on one scale down the list. Early and
 * late are told by side, in one calm hue, never by color. Each opens its tracker's detail.
 */
export function DriftList({ drift, onSelectTracker }: DriftListProps) {
  const scale = Math.max(MIN_SCALE_DAYS, ...drift.map(({ days }) => Math.abs(days)));
  return (
    <div className="flex flex-col">
      <div aria-hidden className="grid grid-cols-3 px-4 pb-1.5 text-muted-foreground text-xs">
        <span>Before due</span>
        <span className="text-center">Due</span>
        <span className="text-right">After due</span>
      </div>
      <ol className="flex flex-col overflow-hidden rounded-[1.375rem] border border-border/70 bg-card">
        {drift.map(({ tracker, days, count }) => (
          <li key={tracker.id} className="border-border/70 not-first:border-t">
            <button
              type="button"
              onClick={() => onSelectTracker(tracker.id)}
              aria-label={`${tracker.name}: ${averageDriftPhrase(days)}, from ${completionCount(count)}`}
              data-drift={tracker.name}
              className="flex min-h-11 w-full cursor-pointer flex-col gap-2 px-4 py-3 text-left outline-none transition-colors hover:bg-foreground/[0.04] focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset"
            >
              <span className="flex w-full items-baseline gap-3">
                <span className="min-w-0 flex-1 break-words font-semibold leading-snug">
                  {tracker.name}
                </span>
                <span className="shrink-0 font-semibold text-sm tabular-nums">
                  {averageDriftText(days)}
                </span>
                <ChevronRight
                  className="size-4 shrink-0 self-center text-muted-foreground"
                  aria-hidden
                />
              </span>
              <DriftMark days={days} scale={scale} />
              <span className="text-muted-foreground text-xs tabular-nums">
                {completionCount(count)}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}

const HEIGHT_PX = 14;
const MID = HEIGHT_PX / 2;

/** A tracker's average as a dot on a stem from the due line, in the middle. */
function DriftMark({ days, scale }: { days: number; scale: number }) {
  const at = 50 + (days / scale) * 50 * REACH;
  return (
    <svg aria-hidden width="100%" height={HEIGHT_PX} className="overflow-visible" data-days={days}>
      <line x1="0" x2="100%" y1={MID} y2={MID} className="stroke-chart-baseline" strokeWidth={1} />
      <line
        x1="50%"
        x2="50%"
        y1={0}
        y2={HEIGHT_PX}
        className="stroke-chart-due"
        strokeWidth={2}
        strokeLinecap="round"
      />
      <line
        x1="50%"
        x2={`${at}%`}
        y1={MID}
        y2={MID}
        className="stroke-chart-mark"
        strokeWidth={2}
        strokeLinecap="round"
      />
      <circle
        cx={`${at}%`}
        cy={MID}
        r={4.5}
        className="fill-chart-mark stroke-card"
        strokeWidth={2}
      />
    </svg>
  );
}

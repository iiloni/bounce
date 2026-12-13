import type { CompletionRhythm } from '@bounce/shared';
import { ChartColumn } from 'lucide-react';
import { type ReactNode, useId, useMemo } from 'react';
import { DriftList } from '@/components/DriftList/DriftList';
import { EmptyState } from '@/components/EmptyState/EmptyState';
import { InsightsHistory } from '@/components/InsightsHistory/InsightsHistory';
import { RhythmChart } from '@/components/RhythmChart/RhythmChart';
import { useCompletions, useHome, useTrackers } from '@/lib/collections';
import { historyEntries } from '@/lib/history';
import { hourSpanText, hourText, insightsOf, joinNames, peaks } from '@/lib/insights';
import { useLaunchScreenReady } from '@/lib/launchScreen';
import { useLocalRowsReady } from '@/lib/localRows';
import { useAwaitingSync } from '@/lib/syncStatus';
import { useTags, useTrackerTags } from '@/lib/tags';
import { WEEKDAYS_LONG, WEEKDAYS_SHORT } from '@/lib/trackerText';
import { useToday } from '@/lib/useToday';

export interface InsightsProps {
  /** Opens a tracker's detail from its row in Drift or an entry in History. */
  onSelectTracker: (trackerId: string) => void;
}

/**
 * Insights (`docs/spec.md`, "Insights"): Drift, Completion Rhythm and History, worked out on
 * the device from the synced rows, each a section of its own.
 */
export function Insights({ onSelectTracker }: InsightsProps) {
  const { home, isLoading: homeLoading } = useHome();
  const { trackers, isLoading } = useTrackers();
  const { byTracker } = useCompletions();
  const { tags } = useTags();
  const { trackerTags } = useTrackerTags();
  const today = useToday();
  const awaitingHome = useAwaitingSync(homeLoading, home ? 1 : 0);
  const awaitingTrackers = useAwaitingSync(isLoading, trackers.length);
  useLaunchScreenReady(
    useLocalRowsReady('homes', 'trackers', 'completions') && !awaitingHome && !awaitingTrackers,
  );
  const { drift, rhythm } = useMemo(() => insightsOf(trackers, byTracker), [trackers, byTracker]);
  const entries = useMemo(() => historyEntries(trackers, byTracker), [trackers, byTracker]);

  if (awaitingHome || awaitingTrackers) {
    return (
      <p role="status" className="px-1 text-muted-foreground">
        Loading your home…
      </p>
    );
  }
  if (rhythm.total === 0) {
    return (
      <EmptyState icon={ChartColumn} title="Nothing to describe yet">
        As trackers are bounced, Insights shows how far from due each is done, and on which days and
        at what times.
      </EmptyState>
    );
  }
  return (
    <div className="flex w-full flex-col gap-10 pb-4">
      <InsightsSection
        title="Drift"
        description="How far from the due date each tracker is done, on average."
      >
        {drift.length === 0 ? (
          <Note>Drift shows once a tracker has been done for a due date.</Note>
        ) : (
          <DriftList drift={drift} onSelectTracker={onSelectTracker} />
        )}
      </InsightsSection>
      <InsightsSection
        title="Completion Rhythm"
        description="When trackers actually get done. A tracker done twice in a day counts once."
      >
        <Rhythm rhythm={rhythm} />
      </InsightsSection>
      <InsightsSection
        title="History"
        description="Everything done, across trackers. Pick a day on the calendar to see only it."
      >
        <InsightsHistory
          entries={entries}
          tags={tags}
          trackerTags={trackerTags}
          today={today}
          onSelectTracker={onSelectTracker}
        />
      </InsightsSection>
    </div>
  );
}

function InsightsSection({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="@container flex flex-col gap-3">
      <div className="flex flex-col gap-0.5 px-1">
        <h2 id={id} className="font-display font-semibold text-lg tracking-[-0.01em]">
          {title}
        </h2>
        <p className="text-muted-foreground text-sm">{description}</p>
      </div>
      {children}
    </section>
  );
}

function Note({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-[1.375rem] border border-border/70 border-dashed px-5 py-4 text-muted-foreground text-sm">
      {children}
    </p>
  );
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const HOUR_NAMES = HOURS.map(hourSpanText);
const HOUR_TICKS = HOURS.map((hour) => (hour % 6 === 0 ? hourText(hour) : null));

function Rhythm({ rhythm }: { rhythm: CompletionRhythm }) {
  const { byWeekday, byHour, total, untimed } = rhythm;
  const timed = total - untimed;
  const busiestDays = peaks(byWeekday).map((day) => WEEKDAYS_LONG[day] ?? '');
  const busiestHours = peaks(byHour).map(hourText);
  const left =
    untimed === 1
      ? '1 entry logged without a time of day is left out.'
      : `${untimed} entries logged without a time of day are left out.`;

  return (
    <div className="grid @xl:grid-cols-2 gap-3">
      <RhythmCard title="By day of week">
        <RhythmChart
          label="Completions by day of week"
          counts={byWeekday}
          names={WEEKDAYS_LONG}
          ticks={WEEKDAYS_SHORT}
          nameHeading="Day"
          countLabels
        />
        {busiestDays.length > 0 && <Caption>Most often on {joinNames(busiestDays)}.</Caption>}
      </RhythmCard>
      <RhythmCard title="By time of day">
        {timed === 0 ? (
          <p className="flex min-h-36 items-center text-muted-foreground text-sm">
            None of these entries has a time of day yet: each was logged with only a date.
          </p>
        ) : (
          <>
            <RhythmChart
              label="Completions by time of day"
              counts={byHour}
              names={HOUR_NAMES}
              ticks={HOUR_TICKS}
              tickAlign="start"
              nameHeading="Hour"
            />
            {busiestHours.length > 0 && (
              <Caption>
                Most often in the {joinNames(busiestHours)} hour{busiestHours.length > 1 && 's'}.
              </Caption>
            )}
            {untimed > 0 && <Caption>{left}</Caption>}
          </>
        )}
      </RhythmCard>
    </div>
  );
}

function RhythmCard({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="flex min-w-0 flex-col gap-3 rounded-[1.375rem] border border-border/70 bg-card px-5 pt-4 pb-4"
    >
      <h3 id={id} className="font-semibold text-sm">
        {title}
      </h3>
      {children}
    </section>
  );
}

function Caption({ children }: { children: ReactNode }) {
  return <p className="text-muted-foreground text-sm">{children}</p>;
}

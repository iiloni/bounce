import {
  addDays,
  addMonths,
  type CalendarDate,
  daysInMonth,
  monthStart,
  partsOf,
  weekdayOf,
} from '@bounce/shared';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { haptics } from '@/lib/haptics';
import { fullDate, WEEKDAYS_SHORT } from '@/lib/trackerText';
import { cn } from '@/lib/utils';

export interface HistoryCalendarProps {
  /** How many entries each day has. A day with any is filled in and can be picked. */
  counts: ReadonlyMap<CalendarDate, number>;
  today: CalendarDate;
  onSelectDay: (date: CalendarDate) => void;
  /** A due date, which the calendar rings. */
  dueOn?: CalendarDate | null;
  /**
   * The day picked, which shows pressed. Left out, the days are plain buttons that do
   * something, rather than toggles.
   */
  selected?: CalendarDate | null;
  /** The first day of the month shown. Left out, the calendar keeps it, from today's month. */
  month?: CalendarDate;
  onMonthChange?: (month: CalendarDate) => void;
  /** The earliest month that can be shown, by its first day. Left out, any can. */
  firstMonth?: CalendarDate | null;
  /** What a day with entries says after its date. */
  describe?: (count: number) => string;
}

const monthName = new Intl.DateTimeFormat(undefined, {
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});

const done = () => 'done';

/** A month of days, the ones with entries filled in, back to earlier months and up to today's. */
export function HistoryCalendar({
  counts,
  today,
  onSelectDay,
  dueOn = null,
  selected,
  month: shownMonth,
  onMonthChange,
  firstMonth = null,
  describe = done,
}: HistoryCalendarProps) {
  const [ownMonth, setOwnMonth] = useState(() => monthStart(today));
  const month = shownMonth ?? ownMonth;
  const { year, month: monthNumber } = partsOf(month);
  const length = daysInMonth(year, monthNumber);
  const first = weekdayOf(month);
  const move = (by: number) => {
    haptics.selection();
    const next = addMonths(month, by);
    setOwnMonth(next);
    onMonthChange?.(next);
  };
  const arrow =
    'flex size-11 items-center justify-center rounded-xl outline-none hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring/70 focus-visible:ring-inset disabled:opacity-30';
  const toggles = selected !== undefined;

  return (
    <section aria-label="Calendar" className="flex flex-col gap-1">
      <div className="flex items-center">
        <button
          type="button"
          aria-label="Previous month"
          disabled={firstMonth !== null && month <= firstMonth}
          onClick={() => move(-1)}
          className={arrow}
        >
          <ChevronLeft className="size-5" aria-hidden />
        </button>
        <p aria-live="polite" className="flex-1 text-center font-medium text-sm">
          {monthName.format(new Date(`${month}T00:00:00Z`))}
        </p>
        <button
          type="button"
          aria-label="Next month"
          disabled={month >= monthStart(today)}
          onClick={() => move(1)}
          className={arrow}
        >
          <ChevronRight className="size-5" aria-hidden />
        </button>
      </div>
      <div aria-hidden className="grid grid-cols-7 text-center text-muted-foreground text-xs">
        {WEEKDAYS_SHORT.map((name, index) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: weekday names may repeat in a language.
          <span key={index} className="py-1">
            {name}
          </span>
        ))}
      </div>
      <div className="grid grid-cols-7 gap-y-0.5">
        {Array.from({ length }, (_, index) => {
          const day = index + 1;
          const date = addDays(month, index);
          const count = counts.get(date) ?? 0;
          const due = date === dueOn;
          const style = day === 1 ? { gridColumnStart: first + 1 } : undefined;
          const label = [fullDate(date), count > 0 && describe(count), due && 'due']
            .filter(Boolean)
            .join(', ');
          const cell = cn(
            'mx-auto flex size-11 items-center justify-center rounded-full text-sm tabular-nums',
            due && 'ring-1 ring-foreground/40 ring-inset',
            date === today && 'font-semibold',
          );
          const picked = toggles && date === selected;
          return count > 0 ? (
            <button
              key={date}
              type="button"
              data-date={date}
              data-done=""
              aria-label={label}
              aria-pressed={toggles ? picked : undefined}
              style={style}
              onClick={() => {
                haptics.selection();
                onSelectDay(date);
              }}
              className={cn(
                cell,
                'cursor-pointer bg-primary font-medium text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-[3px] focus-visible:ring-ring/50',
                picked && 'ring-[3px] ring-brand ring-offset-2 ring-offset-background',
              )}
            >
              {day}
            </button>
          ) : (
            <span
              key={date}
              data-date={date}
              aria-hidden={due ? undefined : true}
              style={style}
              className={cn(cell, date > today && 'text-muted-foreground/60')}
            >
              {due ? (
                <>
                  <span aria-hidden>{day}</span>
                  <span className="sr-only">{label}</span>
                </>
              ) : (
                day
              )}
            </span>
          );
        })}
      </div>
    </section>
  );
}

import type { ScheduleType } from '@bounce/shared';
import { CalendarDays, type LucideIcon, NotebookPen, Tally5, Timer } from 'lucide-react';

/** The subtle mark of each schedule type, wherever a tracker or a group of them names it. */
export const SCHEDULE_TYPE_ICONS: Record<ScheduleType, LucideIcon> = {
  relative: Timer,
  fixed_calendar: CalendarDays,
  /** Only logged, with no due date. */
  none: NotebookPen,
  /** Due after so many uses, counted. */
  usage: Tally5,
};

export const NoScheduleIcon = SCHEDULE_TYPE_ICONS.none;

/** What the mark says, for a screen reader, beside a line that does not name the type. */
export const SCHEDULE_MARK_PHRASES: Record<ScheduleType, string> = {
  relative: 'Repeats from each completion.',
  fixed_calendar: 'On calendar dates.',
  // The line itself starts with "No schedule".
  none: '',
  usage: 'Counted in uses.',
};

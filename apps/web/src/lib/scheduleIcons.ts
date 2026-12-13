import type { ScheduleType } from '@bounce/shared';
import { CalendarDays, type LucideIcon, NotebookPen, Timer } from 'lucide-react';

/** The subtle mark of each schedule type, wherever a tracker or a group of them names it. */
export const SCHEDULE_TYPE_ICONS: Record<ScheduleType, LucideIcon> = {
  relative: Timer,
  fixed_calendar: CalendarDays,
  /** Only logged, with no due date. */
  none: NotebookPen,
};

export const NoScheduleIcon = SCHEDULE_TYPE_ICONS.none;

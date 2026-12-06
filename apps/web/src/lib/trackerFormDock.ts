import { createStore } from './store';

/**
 * The new tracker form's controls, which a phone's dock shows in place of its tabs while the form
 * is open, as it turns to a tracker's own dock (ADR 0008): the way back a step and the button that
 * moves on, where New tracker was. The form publishes them; the dock only draws them.
 */
export interface TrackerFormDock {
  /** The form's element id, which the dock's submit button names. */
  form: string;
  /** The step shown, from 0. */
  step: number;
  /** The steps a tracker needs; the optional details are past them. */
  needed: number;
  /** Whether moving on creates the tracker, rather than going to the next step. */
  creates: boolean;
  /** A moment after a step is shown, while a second tap of Next would create from it unseen. */
  waiting: boolean;
  /** Whether the way back leaves the form, rather than going back a step. */
  first: boolean;
  back: () => void;
}

export const trackerFormDock = createStore<TrackerFormDock | null>(null);

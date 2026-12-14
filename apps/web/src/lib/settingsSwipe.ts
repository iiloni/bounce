import { motionValue, useReducedMotion, useTransform } from 'motion/react';

/**
 * Shared by the settings content and its chrome (title, dock) so a pull moves the whole page.
 * The new tracker page pulls away the same way (`Page`'s `onPull`).
 */
export const settingsDragY = motionValue(0);

export function useSettingsSwipeY() {
  const reducedMotion = useReducedMotion();
  return useTransform(() => (reducedMotion ? 0 : settingsDragY.get()));
}

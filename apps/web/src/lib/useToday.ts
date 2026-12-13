import { dateInZone } from '@bounce/shared';
import { useHome } from './collections';

/** Today in the home's time zone, or the device's until the home has arrived. */
export function useToday() {
  const { home } = useHome();
  return dateInZone(new Date(), home?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
}

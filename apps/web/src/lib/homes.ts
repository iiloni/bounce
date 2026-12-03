import { homesCollection, write } from './collections';

/**
 * Moves the home to another time zone. Dates already written stay as they are; what the app
 * works out from the zone, such as today and what is due, follows at once. The server moves the
 * reminders' rings in the same transaction (ADR 0007).
 */
export function setHomeTimeZone(timeZone: string) {
  const [home] = homesCollection.values();
  if (!home) throw new Error('The home has not reached this device yet.');
  if (home.timeZone === timeZone) return null;
  return write(() =>
    homesCollection.update(home.id, (draft) => {
      draft.timeZone = timeZone;
    }),
  );
}

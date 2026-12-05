import { openTrackerId } from './trackerView';

/**
 * The detail pane is gone: a tracker opens in a full view (`lib/trackerView.ts`, ADR 0008). What
 * is left names the open tracker as the pane named it (`tracker:<id>`) for the catalog, which
 * marks that tracker's card, until it reads `openTrackerId` from there instead.
 */

const PREFIX = 'tracker:';

export const detailPane = {
  use() {
    const id = openTrackerId.use();
    return id === null ? null : { key: `${PREFIX}${id}` };
  },
};

/** Marks a tracker as open, as opening its view does, for tests of a page beneath it. */
export function showDetail({ key }: { key: string; title?: string; content?: unknown }) {
  if (key.startsWith(PREFIX)) openTrackerId.set(key.slice(PREFIX.length));
}

export function closeDetail() {
  openTrackerId.set(null);
}

import { useRef } from 'react';
import { Page } from '@/components/Page/Page';
import { TrackerCatalog } from '@/components/TrackerCatalog/TrackerCatalog';
import { openTrackerDetail } from '@/components/TrackerDetail/TrackerDetail';
import { useFilterPanelShift } from '@/lib/filterPanel';

/** The catalog of every tracker, for management: grouped, filtered and searched. */
export default function TrackersPage() {
  const page = useRef<HTMLDivElement>(null);
  // Its content gives way to the search and filter panel beside the dock where the gutter is narrow.
  const shift = useFilterPanelShift(page);
  return (
    <div
      ref={page}
      className="w-full transition-[padding-left] duration-500 ease-[var(--ease-emphasized)]"
      style={{ paddingLeft: shift }}
    >
      <TrackerCatalog
        onSelectTracker={openTrackerDetail}
        frame={(content, selection) => (
          <Page title="Trackers" gallery selection={selection}>
            {content}
          </Page>
        )}
      />
    </div>
  );
}

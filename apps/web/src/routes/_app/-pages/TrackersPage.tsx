import { motion } from 'motion/react';
import { useRef } from 'react';
import { Page } from '@/components/Page/Page';
import { TrackerCatalog } from '@/components/TrackerCatalog/TrackerCatalog';
import { openTrackerDetail } from '@/components/TrackerDetail/TrackerDetail';
import { useFilterPanelShift } from '@/lib/filterPanel';

/** The catalog of every tracker, for management: grouped, filtered and searched. */
export default function TrackersPage() {
  const page = useRef<HTMLDivElement>(null);
  // Its content gives way to the search and filter panel beside the dock where the gutter is
  // narrow: laid out beside it at once, and drawn along with the panel as it comes and goes. A
  // tracker's pane glides it from where the panel puts it in one column width to the other.
  const { shift, x, box } = useFilterPanelShift(page);
  return (
    <motion.div ref={page} className="w-full" style={{ paddingLeft: shift, x }}>
      <TrackerCatalog
        onSelectTracker={openTrackerDetail}
        frame={(content, selection) => (
          <Page title="Trackers" gallery selection={selection} box={box}>
            {content}
          </Page>
        )}
      />
    </motion.div>
  );
}

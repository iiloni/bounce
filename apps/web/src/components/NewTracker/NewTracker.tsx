import { dateInZone } from '@bounce/shared';
import { type RefObject, useRef } from 'react';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { TrackerForm } from '@/components/TrackerForm/TrackerForm';
import { useHome } from '@/lib/collections';
import { newTrackerOpen } from '@/lib/dockState';

/**
 * The new tracker form, which the dock's create button opens over any page: a sheet on a
 * phone, a centred dialog on a desktop.
 */
export function NewTracker() {
  const open = newTrackerOpen.use();
  const name = useRef<HTMLInputElement>(null);
  const close = () => newTrackerOpen.set(false);
  return (
    <ManagementSurface open={open} title="New tracker" onClose={close} initialFocusRef={name}>
      <NewTrackerForm nameRef={name} onCreated={close} />
    </ManagementSurface>
  );
}

function NewTrackerForm({
  nameRef,
  onCreated,
}: {
  nameRef: RefObject<HTMLInputElement | null>;
  onCreated: () => void;
}) {
  const { home } = useHome();
  const today = dateInZone(
    new Date(),
    home?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone,
  );
  return <TrackerForm today={today} nameRef={nameRef} onDone={onCreated} />;
}

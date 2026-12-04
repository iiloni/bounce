import type { Tag } from '@bounce/shared';
import { Plus } from 'lucide-react';
import { useRef } from 'react';
import { IconButton } from '@/components/IconButton/IconButton';
import { ManagementSurface } from '@/components/ManagementSurface/ManagementSurface';
import { TagEditor } from '@/components/TagForm/TagForm';
import { haptics } from '@/lib/haptics';
import { cn } from '@/lib/utils';

export type NewTagRequest = {
  parentId: string | null;
  /** A top-level tag's color to start from, such as one no root holds yet. */
  color?: Tag['color'];
  /** Assigns the tag just made, as the picker that asked for it does. */
  onCreated: (id: string) => void;
};

/** Catch's "+" in a tag picker's corner, which opens the form for a new tag to assign at once. */
export function NewTagButton({ onClick, className }: { onClick: () => void; className?: string }) {
  return (
    <IconButton
      type="button"
      label="New tag"
      className={cn('size-11 shrink-0 rounded-xl text-muted-foreground [&_svg]:size-5', className)}
      onClick={() => {
        haptics.toggle();
        onClick();
      }}
    >
      <Plus />
    </IconButton>
  );
}

/**
 * The form a picker's New tag opens, over the picker, which stays as it was beneath it: a
 * sheet on a phone, a centred dialog on a desktop.
 */
export function NewTagSheet({
  request,
  tags,
  onClose,
}: {
  request: NewTagRequest | null;
  tags: readonly Tag[];
  onClose: () => void;
}) {
  const nameRef = useRef<HTMLInputElement>(null);
  return (
    <ManagementSurface
      open={request !== null}
      title="New tag"
      onClose={onClose}
      initialFocusRef={nameRef}
    >
      {request && (
        <TagEditor
          tags={tags}
          initial={{ parentId: request.parentId, color: request.color ?? null }}
          onCreated={request.onCreated}
          onDone={onClose}
          nameRef={nameRef}
        />
      )}
    </ManagementSurface>
  );
}

import type { ReactNode } from 'react';
import { type HeaderSelection, PageHeader } from '@/components/PageHeader/PageHeader';
import { SessionNotice } from '@/components/SessionNotice/SessionNotice';
import { cn } from '@/lib/utils';

/**
 * A page of the app: its header, why the server turns it down if it does, and its content.
 * A `wide` page has room on a desktop for a column beside its content, as Settings lists its
 * pages; a `gallery` page has room for a gallery of cards and a column beside it, as the
 * Trackers catalog has.
 */
export function Page({
  title,
  wide = false,
  gallery = false,
  selection = null,
  children,
}: {
  title: string;
  /** What is selected on the page, which its header's corners turn into (`HeaderSelection`). */
  selection?: HeaderSelection | null;
  wide?: boolean;
  gallery?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={cn(
        'mx-auto flex w-full max-w-2xl flex-col',
        gallery ? 'md:max-w-7xl' : wide ? 'md:max-w-5xl' : 'md:max-w-3xl',
      )}
    >
      <PageHeader title={title} selection={selection} />
      <div className="flex flex-col gap-6 pt-4 pr-[max(1rem,var(--safe-right))] pl-[max(1rem,var(--safe-left))] md:px-8">
        <SessionNotice />
        {children}
      </div>
    </div>
  );
}

import { createFileRoute } from '@tanstack/react-router';
import { BrandLockup } from '@/components/BrandLockup/BrandLockup';
import { ServerStatus } from '@/components/ServerStatus/ServerStatus';

export const Route = createFileRoute('/')({ component: Home });

function Home() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-6 pt-[calc(var(--safe-top)+1rem)] pr-[calc(var(--safe-right)+1rem)] pb-[calc(var(--safe-bottom)+1rem)] pl-[calc(var(--safe-left)+1rem)] text-center">
      <BrandLockup />
      <ServerStatus />
    </main>
  );
}

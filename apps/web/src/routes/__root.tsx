import { createRootRoute, type ErrorComponentProps, Outlet } from '@tanstack/react-router';

export const Route = createRootRoute({
  component: Outlet,
  errorComponent: RootError,
});

function RootError({ error, reset }: ErrorComponentProps) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-4 text-center">
      <h1 className="font-bold text-2xl">Something went wrong</h1>
      <p className="max-w-md text-muted-foreground text-sm">
        {error instanceof Error ? error.message : String(error)}
      </p>
      <button
        type="button"
        onClick={reset}
        className="min-h-11 rounded-md bg-primary px-5 font-medium text-primary-foreground text-sm"
      >
        Try again
      </button>
    </main>
  );
}

import { type ComponentProps, lazy, Suspense } from 'react';
import { DescriptionPreview } from './DescriptionPreview';

/** Loaded only to edit notes, never to open a tracker or the app. */
const Editor = lazy(() =>
  import('./DescriptionEditor').then((module) => ({ default: module.DescriptionEditor })),
);

/**
 * The editor, with the notes drawn as the preview draws them while its chunk loads, as tall as the
 * editor will be (its `min-height` in `styles.css`), so its arrival moves nothing.
 */
export function LazyDescriptionEditor(props: ComponentProps<typeof Editor>) {
  return (
    <Suspense
      fallback={
        <div className="min-h-24">
          <DescriptionPreview blocks={props.initialContent} />
        </div>
      }
    >
      <Editor {...props} />
    </Suspense>
  );
}

import { type ComponentProps, lazy, Suspense } from 'react';
import { DescriptionPreview } from './DescriptionPreview';

/** Loaded only to edit notes, never to open a tracker or the app. */
const Editor = lazy(() =>
  import('./DescriptionEditor').then((module) => ({ default: module.DescriptionEditor })),
);

/** The editor, with the notes drawn as the preview draws them while its chunk loads. */
export function LazyDescriptionEditor(props: ComponentProps<typeof Editor>) {
  return (
    <Suspense fallback={<DescriptionPreview blocks={props.initialContent} />}>
      <Editor {...props} />
    </Suspense>
  );
}

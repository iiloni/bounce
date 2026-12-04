import { createFileRoute } from '@tanstack/react-router';
import { TagManager } from '@/components/TagManager/TagManager';

export const Route = createFileRoute('/_app/settings/tags')({ component: TagManager });

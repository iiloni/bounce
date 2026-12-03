import { createFileRoute } from '@tanstack/react-router';
import { HomeSettings } from '@/components/HomeSettings/HomeSettings';

export const Route = createFileRoute('/_app/settings/home')({ component: HomeSettings });

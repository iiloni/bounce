import { createFileRoute } from '@tanstack/react-router';
import { AppearanceSettings } from '@/components/AppearanceSettings/AppearanceSettings';

export const Route = createFileRoute('/_app/settings/appearance')({
  component: AppearanceSettings,
});

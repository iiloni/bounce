import { createFileRoute } from '@tanstack/react-router';
import { CategoriesSettings } from '@/components/CategoriesSettings/CategoriesSettings';

export const Route = createFileRoute('/_app/settings/categories')({
  component: CategoriesSettings,
});

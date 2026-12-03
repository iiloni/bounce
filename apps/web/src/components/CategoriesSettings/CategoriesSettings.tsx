import { CategoryManager } from '@/components/CategoryManager/CategoryManager';
import { TagManager } from '@/components/TagManager/TagManager';

/** Settings' page for how the home's trackers are organized: categories, then tags. */
export function CategoriesSettings() {
  return (
    <div className="flex flex-col gap-6">
      <CategoryManager />
      <TagManager />
    </div>
  );
}

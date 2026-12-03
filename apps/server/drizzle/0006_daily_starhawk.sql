ALTER TABLE "trackers" RENAME COLUMN "category_id" TO "primary_tag_id";--> statement-breakpoint
ALTER TABLE "trackers" DROP CONSTRAINT "trackers_home_id_category_id_categories_home_id_id_fk";
--> statement-breakpoint
DROP INDEX "trackers_home_id_category_id_index";--> statement-breakpoint
ALTER TABLE "tags" ADD COLUMN "parent_id" uuid;--> statement-breakpoint
ALTER TABLE "tags" ADD COLUMN "icon" text;--> statement-breakpoint
ALTER TABLE "tags" ADD COLUMN "color" text;--> statement-breakpoint
ALTER TABLE "tags" ADD COLUMN "position" text;--> statement-breakpoint
-- Categories and flat tags previously had independent ID spaces. Use the same
-- reversible category ID mapping as queued device writes, including offline creates.
CREATE TEMP TABLE category_roots ON COMMIT DROP AS
SELECT *, (translate(left(id::text, 1), '0123456789abcdef', 'fedcba9876543210') || substr(id::text, 2))::uuid AS tag_id,
  row_number() OVER (PARTITION BY home_id, color ORDER BY position COLLATE "C", id) AS color_rank
FROM categories;
--> statement-breakpoint
INSERT INTO tags (home_id, id, name, icon, color, position, created_at, updated_at)
SELECT home_id, tag_id, name, CASE WHEN icon IN ('tag', 'briefcase', 'house', 'heart', 'book-open', 'graduation-cap', 'lightbulb', 'plane', 'map-pin', 'globe', 'car', 'bike', 'train', 'utensils', 'cooking-pot', 'coffee', 'shopping-cart', 'gift', 'wallet', 'landmark', 'chart-no-axes-combined', 'code', 'laptop', 'smartphone', 'camera', 'image', 'music', 'film', 'gamepad-2', 'palette', 'paintbrush', 'pen', 'notebook', 'calendar', 'clock', 'check', 'list-todo', 'target', 'flag', 'star', 'sparkles', 'rocket', 'flask-conical', 'wrench', 'hammer', 'key-round', 'shield', 'stethoscope', 'pill', 'dumbbell', 'footprints', 'leaf', 'flower-2', 'trees', 'sun', 'moon', 'cloud', 'paw-print', 'baby', 'users', 'message-circle', 'mail', 'archive', 'folder', 'building-2', 'bath', 'bed', 'sofa', 'spray-can', 'brush', 'washing-machine', 'shirt', 'refrigerator', 'trash-2', 'recycle', 'droplets', 'plug', 'thermometer', 'flame', 'receipt', 'file-text') THEN icon END,
  CASE WHEN color_rank = 1 THEN color END, position, created_at, updated_at FROM category_roots;
--> statement-breakpoint
UPDATE trackers t SET primary_tag_id = c.tag_id FROM category_roots c
WHERE (t.home_id, t.primary_tag_id) = (c.home_id, c.id);
--> statement-breakpoint
DROP TABLE categories;
--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_home_id_parent_id_tags_home_id_id_fk" FOREIGN KEY ("home_id","parent_id") REFERENCES "public"."tags"("home_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trackers" ADD CONSTRAINT "trackers_home_id_primary_tag_id_tags_home_id_id_fk" FOREIGN KEY ("home_id","primary_tag_id") REFERENCES "public"."tags"("home_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "tags_home_id_parent_id_index" ON "tags" USING btree ("home_id","parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "tags_home_color_unique" ON "tags" USING btree ("home_id","color") WHERE "tags"."color" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "trackers_home_id_primary_tag_id_index" ON "trackers" USING btree ("home_id","primary_tag_id");--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_root_appearance" CHECK ("tags"."parent_id" IS NULL OR ("tags"."icon" IS NULL AND "tags"."color" IS NULL));
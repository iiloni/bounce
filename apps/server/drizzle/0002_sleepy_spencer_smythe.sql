CREATE TABLE "completion_tombstones" (
	"home_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"deleted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"removed" jsonb,
	CONSTRAINT "completion_tombstones_home_id_id_pk" PRIMARY KEY("home_id","id")
);
--> statement-breakpoint
CREATE TABLE "completions" (
	"home_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"tracker_id" uuid NOT NULL,
	"completed_at" timestamp with time zone NOT NULL,
	"time_known" boolean NOT NULL,
	"completed_on" date NOT NULL,
	"zone" text NOT NULL,
	"due_on" date,
	"outside_window" boolean NOT NULL,
	"initial" boolean NOT NULL,
	"note" text,
	"completed_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "completions_home_id_id_pk" PRIMARY KEY("home_id","id")
);
--> statement-breakpoint
CREATE TABLE "tags" (
	"home_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tags_home_id_id_pk" PRIMARY KEY("home_id","id")
);
--> statement-breakpoint
CREATE TABLE "tracker_tags" (
	"home_id" uuid NOT NULL,
	"tracker_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	CONSTRAINT "tracker_tags_home_id_tracker_id_tag_id_pk" PRIMARY KEY("home_id","tracker_id","tag_id")
);
--> statement-breakpoint
CREATE TABLE "trackers" (
	"home_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"name" text NOT NULL,
	"notes" jsonb,
	"category_id" uuid,
	"schedule_type" text NOT NULL,
	"schedule" jsonb NOT NULL,
	"lead_days" integer,
	"escalation" text NOT NULL,
	"priority" text NOT NULL,
	"duration_minutes" integer,
	"energy" text,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "trackers_home_id_id_pk" PRIMARY KEY("home_id","id")
);
--> statement-breakpoint
ALTER TABLE "completion_tombstones" ADD CONSTRAINT "completion_tombstones_home_id_homes_id_fk" FOREIGN KEY ("home_id") REFERENCES "public"."homes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "completions" ADD CONSTRAINT "completions_completed_by_user_id_fk" FOREIGN KEY ("completed_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "completions" ADD CONSTRAINT "completions_home_id_tracker_id_trackers_home_id_id_fk" FOREIGN KEY ("home_id","tracker_id") REFERENCES "public"."trackers"("home_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tags" ADD CONSTRAINT "tags_home_id_homes_id_fk" FOREIGN KEY ("home_id") REFERENCES "public"."homes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracker_tags" ADD CONSTRAINT "tracker_tags_home_id_tracker_id_trackers_home_id_id_fk" FOREIGN KEY ("home_id","tracker_id") REFERENCES "public"."trackers"("home_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tracker_tags" ADD CONSTRAINT "tracker_tags_home_id_tag_id_tags_home_id_id_fk" FOREIGN KEY ("home_id","tag_id") REFERENCES "public"."tags"("home_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trackers" ADD CONSTRAINT "trackers_home_id_homes_id_fk" FOREIGN KEY ("home_id") REFERENCES "public"."homes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trackers" ADD CONSTRAINT "trackers_home_id_category_id_categories_home_id_id_fk" FOREIGN KEY ("home_id","category_id") REFERENCES "public"."categories"("home_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "completions_home_id_tracker_id_index" ON "completions" USING btree ("home_id","tracker_id");--> statement-breakpoint
CREATE INDEX "completions_completed_by_index" ON "completions" USING btree ("completed_by");--> statement-breakpoint
CREATE INDEX "tracker_tags_home_id_tag_id_index" ON "tracker_tags" USING btree ("home_id","tag_id");--> statement-breakpoint
CREATE INDEX "trackers_home_id_category_id_index" ON "trackers" USING btree ("home_id","category_id");
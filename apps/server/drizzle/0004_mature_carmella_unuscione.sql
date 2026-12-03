CREATE TABLE "reminders" (
	"home_id" uuid NOT NULL,
	"id" uuid NOT NULL,
	"tracker_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"kind" text NOT NULL,
	"days_before" integer,
	"time" text,
	"repeat_daily" boolean,
	"local_at" text,
	"time_zone" text,
	"set_on" date,
	"set_at" timestamp with time zone,
	"snoozed_until" timestamp with time zone,
	"snoozed_for" date,
	"fired_at" timestamp with time zone,
	"fire_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reminders_home_id_id_pk" PRIMARY KEY("home_id","id"),
	CONSTRAINT "reminders_kind_fields" CHECK (CASE kind
        WHEN 'due' THEN days_before IS NOT NULL AND time IS NOT NULL AND repeat_daily IS NOT NULL
          AND local_at IS NULL AND time_zone IS NULL AND set_on IS NULL AND set_at IS NULL
          AND (snoozed_until IS NULL) = (snoozed_for IS NULL)
        WHEN 'once' THEN local_at IS NOT NULL AND time_zone IS NOT NULL AND set_on IS NOT NULL
          AND set_at IS NOT NULL AND days_before IS NULL AND time IS NULL
          AND repeat_daily IS NULL AND snoozed_for IS NULL
        ELSE false
      END)
);
--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reminders" ADD CONSTRAINT "reminders_home_id_tracker_id_trackers_home_id_id_fk" FOREIGN KEY ("home_id","tracker_id") REFERENCES "public"."trackers"("home_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "reminders_home_id_tracker_id_index" ON "reminders" USING btree ("home_id","tracker_id");--> statement-breakpoint
CREATE INDEX "reminders_user_id_index" ON "reminders" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "reminders_fire_at_index" ON "reminders" USING btree ("fire_at") WHERE fire_at IS NOT NULL;
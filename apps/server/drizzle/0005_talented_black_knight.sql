CREATE TABLE "user_settings" (
	"user_id" text PRIMARY KEY NOT NULL,
	"show_home_freshness" boolean DEFAULT true NOT NULL,
	"sound" boolean DEFAULT true NOT NULL,
	"snooze_minutes" integer DEFAULT 30 NOT NULL,
	"reminder_times" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_settings_snooze_minutes" CHECK ("user_settings"."snooze_minutes" IN (15, 30, 60))
);
--> statement-breakpoint
ALTER TABLE "user_settings" ADD CONSTRAINT "user_settings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
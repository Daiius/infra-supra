CREATE TABLE "events" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "events_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"visit_id" uuid NOT NULL,
	"seq" smallint NOT NULL,
	"play_id" uuid,
	"type" text NOT NULL,
	"month" smallint,
	"app" text NOT NULL,
	"props" jsonb DEFAULT '{}' NOT NULL,
	CONSTRAINT "events_visit_seq_key" UNIQUE("visit_id","seq"),
	CONSTRAINT "events_type_check" CHECK ("type" in ('setup_viewed', 'setup_completed', 'play_started', 'month_advanced', 'app_error'))
);
--> statement-breakpoint
CREATE INDEX "events_created_at_idx" ON "events" ("created_at");
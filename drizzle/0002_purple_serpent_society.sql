ALTER TABLE "invitations" ADD COLUMN "wanted" jsonb;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "pkg" jsonb;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "agreed_package" jsonb;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "reminder_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "last_outbound_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "tactic" text;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "campaign_name" text;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "go_live" text;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "cutoff_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "total_budget" integer;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "max_per_creator" integer;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "wanted" jsonb;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "timing" text DEFAULT 'demo' NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "clock_offset_min" integer DEFAULT 0 NOT NULL;
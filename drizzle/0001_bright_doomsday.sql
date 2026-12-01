ALTER TABLE "invitations" ADD COLUMN "platform" text;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "followers" integer;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "engagement_rate" real;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "avg_reel_views" integer;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "reply_count" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "invitations" ADD COLUMN "reopened_at" timestamp with time zone;
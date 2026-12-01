CREATE TABLE "events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"run_id" uuid NOT NULL,
	"invitation_id" text,
	"type" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invitations" (
	"run_id" uuid NOT NULL,
	"id" text NOT NULL,
	"position" integer NOT NULL,
	"creator_id" text NOT NULL,
	"creator_name" text NOT NULL,
	"creator_email" text NOT NULL,
	"niche" text,
	"standard_fee" integer NOT NULL,
	"max_fee" integer NOT NULL,
	"campaign" text,
	"deliverables" text,
	"post_deadline" text,
	"manager_email" text NOT NULL,
	"state" text DEFAULT 'PENDING' NOT NULL,
	"offered_fee" integer NOT NULL,
	"last_stated_fee" integer,
	"agreed_fee" integer,
	"counter_used" boolean DEFAULT false NOT NULL,
	"clarify_used" boolean DEFAULT false NOT NULL,
	"reminder_sent" boolean DEFAULT false NOT NULL,
	"do_not_contact" boolean DEFAULT false NOT NULL,
	"escalation_sent" boolean DEFAULT false NOT NULL,
	"closing_sent" boolean DEFAULT false NOT NULL,
	"has_replied" boolean DEFAULT false NOT NULL,
	"invite_sent_at" timestamp with time zone,
	"thread_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invitations_run_id_id_pk" PRIMARY KEY("run_id","id")
);
--> statement-breakpoint
CREATE TABLE "messages" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"run_id" uuid NOT NULL,
	"invitation_id" text,
	"direction" text NOT NULL,
	"kind" text NOT NULL,
	"from_email" text NOT NULL,
	"to_email" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"provider_message_id" text,
	"thread_id" text,
	"classifier_json" jsonb,
	"processed_at" timestamp with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_attempt_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "runs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"filename" text NOT NULL,
	"file_hash" text NOT NULL,
	"status" text NOT NULL,
	"errors" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"manager_emails" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"hard_deadline_at" timestamp with time zone,
	"summary_claimed_at" timestamp with time zone,
	"summary_sent_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "events" ADD CONSTRAINT "events_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_run_id_runs_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."runs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "messages" ADD CONSTRAINT "messages_run_id_invitation_id_invitations_run_id_id_fk" FOREIGN KEY ("run_id","invitation_id") REFERENCES "public"."invitations"("run_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "events_run_idx" ON "events" USING btree ("run_id","created_at");--> statement-breakpoint
CREATE INDEX "invitations_state_idx" ON "invitations" USING btree ("run_id","state");--> statement-breakpoint
CREATE UNIQUE INDEX "messages_provider_message_id_uq" ON "messages" USING btree ("provider_message_id");--> statement-breakpoint
CREATE INDEX "messages_unprocessed_idx" ON "messages" USING btree ("direction","processed_at");--> statement-breakpoint
CREATE INDEX "messages_invitation_idx" ON "messages" USING btree ("run_id","invitation_id","created_at");--> statement-breakpoint
CREATE INDEX "runs_hash_idx" ON "runs" USING btree ("file_hash","created_at");
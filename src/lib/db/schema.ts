import {
  pgTable,
  uuid,
  text,
  integer,
  boolean,
  real,
  timestamp,
  jsonb,
  bigserial,
  primaryKey,
  foreignKey,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { Package } from "@/lib/machine/package";

/** Master prompt §7. All state lives here; the app is serverless and stateless. */

export const runs = pgTable(
  "runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    filename: text("filename").notNull(),
    fileHash: text("file_hash").notNull(),
    status: text("status", { enum: ["DRAFT", "REJECTED", "ACTIVE", "COMPLETED"] }).notNull(),
    errors: jsonb("errors").notNull().default([]),
    managerEmails: jsonb("manager_emails").$type<string[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    hardDeadlineAt: timestamp("hard_deadline_at", { withTimezone: true }),
    // Campaign settings (null for the plain roster uploads used by the demo timing)
    campaignName: text("campaign_name"),
    goLive: text("go_live"),
    /** Talks must close this long before go-live so creators have time to make and get content approved. */
    cutoffAt: timestamp("cutoff_at", { withTimezone: true }),
    totalBudget: integer("total_budget"),
    maxPerCreator: integer("max_per_creator"),
    wanted: jsonb("wanted").$type<Package | null>(),
    /** "demo" = the 2-hour cycle from the course brief. "campaign" = days, ending 4 days before go-live. */
    timing: text("timing", { enum: ["demo", "campaign"] }).notNull().default("demo"),
    /** Demo helper: how far this run's clock has been skipped ahead. */
    clockOffsetMin: integer("clock_offset_min").notNull().default(0),
    /** Claimed under a lock before sending; guarded by summary_sent_at IS NULL so the summary goes out at most once. */
    summaryClaimedAt: timestamp("summary_claimed_at", { withTimezone: true }),
    summarySentAt: timestamp("summary_sent_at", { withTimezone: true }),
  },
  (t) => [index("runs_hash_idx").on(t.fileHash, t.createdAt)],
);

export const invitations = pgTable(
  "invitations",
  {
    runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
    /** The invite_id from the roster, e.g. INV-001. */
    id: text("id").notNull(),
    position: integer("position").notNull(),

    // roster data
    creatorId: text("creator_id").notNull(),
    creatorName: text("creator_name").notNull(),
    creatorEmail: text("creator_email").notNull(),
    niche: text("niche"),
    platform: text("platform"),
    followers: integer("followers"),
    engagementRate: real("engagement_rate"),
    avgReelViews: integer("avg_reel_views"),
    standardFee: integer("standard_fee").notNull(),
    maxFee: integer("max_fee").notNull(),
    campaign: text("campaign"),
    deliverables: text("deliverables"),
    postDeadline: text("post_deadline"),
    managerEmail: text("manager_email").notNull(),

    // state machine (lib/machine/types.ts: Inv)
    state: text("state", { enum: ["PENDING", "CLARIFYING", "CONFIRMED", "DECLINED", "NO_RESPONSE", "ESCALATED"] }).notNull().default("PENDING"),
    offeredFee: integer("offered_fee").notNull(),
    lastStatedFee: integer("last_stated_fee"),
    agreedFee: integer("agreed_fee"),
    counterUsed: boolean("counter_used").notNull().default(false),
    clarifyUsed: boolean("clarify_used").notNull().default(false),
    reminderSent: boolean("reminder_sent").notNull().default(false),
    doNotContact: boolean("do_not_contact").notNull().default(false),
    escalationSent: boolean("escalation_sent").notNull().default(false),
    closingSent: boolean("closing_sent").notNull().default(false),
    hasReplied: boolean("has_replied").notNull().default(false),
    replyCount: integer("reply_count").notNull().default(0),
    /** Set when a manager reopens an escalated invitation, so its timers restart. */
    reopenedAt: timestamp("reopened_at", { withTimezone: true }),
    wanted: jsonb("wanted").$type<Package | null>(),
    /** The deliverables currently being discussed (can shrink if the creator offers less). */
    pkg: jsonb("pkg").$type<Package | null>(),
    /** What the creator finally agreed to deliver. */
    agreedPackage: jsonb("agreed_package").$type<Package | null>(),
    reminderCount: integer("reminder_count").notNull().default(0),
    lastOutboundAt: timestamp("last_outbound_at", { withTimezone: true }),
    /** A line or two about the product, written by the manager and used as-is in the invitation. */
    about: text("about"),

    /** Invitations are inserted first and sent by the tick, so a crash can never double-send. */
    inviteSentAt: timestamp("invite_sent_at", { withTimezone: true }),
    threadId: text("thread_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.runId, t.id] }), index("invitations_state_idx").on(t.runId, t.state)],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
    invitationId: text("invitation_id"),
    direction: text("direction", { enum: ["in", "out"] }).notNull(),
    kind: text("kind").notNull(),
    fromEmail: text("from_email").notNull(),
    toEmail: text("to_email").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    /** The RFC Message-ID. UNIQUE, so a duplicate delivery can only be processed once. */
    providerMessageId: text("provider_message_id"),
    threadId: text("thread_id"),
    classifierJson: jsonb("classifier_json"),
    /** Which drafting style this outbound email used, for example counter_max:value. Used to learn what works. */
    tactic: text("tactic"),
    /** Inbound only: null until classified and applied. */
    processedAt: timestamp("processed_at", { withTimezone: true }),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("messages_provider_message_id_uq").on(t.providerMessageId),
    foreignKey({ columns: [t.runId, t.invitationId], foreignColumns: [invitations.runId, invitations.id] }).onDelete("cascade"),
    index("messages_unprocessed_idx").on(t.direction, t.processedAt),
    index("messages_invitation_idx").on(t.runId, t.invitationId, t.createdAt),
  ],
);

export const events = pgTable(
  "events",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    runId: uuid("run_id").notNull().references(() => runs.id, { onDelete: "cascade" }),
    invitationId: text("invitation_id"),
    type: text("type").notNull(),
    data: jsonb("data").notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("events_run_idx").on(t.runId, t.createdAt)],
);

export type Run = typeof runs.$inferSelect;
export type InvitationRow = typeof invitations.$inferSelect;
export type MessageRow = typeof messages.$inferSelect;
export type EventRow = typeof events.$inferSelect;

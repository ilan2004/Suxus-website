ALTER TABLE "journal_entries" ADD COLUMN "status" text DEFAULT 'Posted' NOT NULL;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD COLUMN "posted_by" text;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD COLUMN "posted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "journal_entries" ADD COLUMN "void_reason" text;
ALTER TABLE "moq_rules" ALTER COLUMN "min_metres" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "moq_rules" ADD COLUMN "no_moq_required" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "moq_rules" ADD COLUMN "no_moq_confirmed_by" text;--> statement-breakpoint
ALTER TABLE "moq_rules" ADD COLUMN "no_moq_confirmed_via" text;--> statement-breakpoint
ALTER TABLE "moq_rules" ADD COLUMN "no_moq_confirmed_on" date;--> statement-breakpoint
ALTER TABLE "moq_rules" ADD COLUMN "no_moq_evidence" text;
-- hand-written guards (additive): a rule is either a real minimum or an owner-recorded, evidenced "no MOQ required"
ALTER TABLE "moq_rules" ADD CONSTRAINT "moq_rules_min_or_none" CHECK ((no_moq_required = false AND min_metres IS NOT NULL AND min_metres > 0) OR (no_moq_required = true AND min_metres IS NULL));--> statement-breakpoint
ALTER TABLE "moq_rules" ADD CONSTRAINT "moq_rules_no_moq_evidence" CHECK (no_moq_required = false OR (no_moq_confirmed_by IS NOT NULL AND no_moq_confirmed_via IS NOT NULL AND no_moq_confirmed_on IS NOT NULL AND length(trim(coalesce(no_moq_evidence, ''))) >= 10));

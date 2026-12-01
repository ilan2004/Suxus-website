ALTER TABLE "moq_exceptions" ADD COLUMN "after_po" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "moq_exceptions" ADD COLUMN "reason" text;--> statement-breakpoint
ALTER TABLE "moq_exceptions" ADD COLUMN "customer_reapproved" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- an exception recorded after a purchase order existed must carry the reason and the customer's re-approval
ALTER TABLE "moq_exceptions" ADD CONSTRAINT "moq_exceptions_after_po_reason" CHECK (after_po = false OR (customer_reapproved = true AND length(trim(coalesce(reason, ''))) >= 5));

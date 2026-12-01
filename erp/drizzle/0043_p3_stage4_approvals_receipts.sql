CREATE TABLE "procurement_approvals" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" integer NOT NULL,
	"version" integer NOT NULL,
	"event" text NOT NULL,
	"metres" numeric(12, 2),
	"selling_rate" numeric(12, 2),
	"supplier_rate" numeric(12, 2),
	"reason" text,
	"by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "procurement_po_line_changes" (
	"id" serial PRIMARY KEY NOT NULL,
	"po_line_id" integer NOT NULL,
	"old_metres" numeric(12, 2) NOT NULL,
	"new_metres" numeric(12, 2) NOT NULL,
	"reason" text NOT NULL,
	"supplier_via" text NOT NULL,
	"by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "procurement_receipts" (
	"id" serial PRIMARY KEY NOT NULL,
	"po_id" integer NOT NULL,
	"po_line_id" integer NOT NULL,
	"metres" numeric(12, 2) NOT NULL,
	"note" text,
	"recorded_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "procurement_po_lines" ADD COLUMN "received_metres" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "procurement_pos" ADD COLUMN "cancelled_by" text;--> statement-breakpoint
ALTER TABLE "procurement_pos" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "procurement_pos" ADD COLUMN "instruction_codes" text[];--> statement-breakpoint
ALTER TABLE "procurement_pos" ADD COLUMN "receipt_confirmed_by" text;--> statement-breakpoint
ALTER TABLE "procurement_pos" ADD COLUMN "receipt_confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "procurement_pos" ADD COLUMN "receipt_note" text;--> statement-breakpoint
ALTER TABLE "procurement_pos" ADD COLUMN "row_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "cancelled_by" text;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "approved_metres" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "approved_rate" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "approval_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "supply_flag" text;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "supply_flag_mtr" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "supply_flag_note" text;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "supply_flag_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "row_version" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "procurement_responses" ADD COLUMN "impact_note" text;--> statement-breakpoint
ALTER TABLE "procurement_approvals" ADD CONSTRAINT "procurement_approvals_request_id_procurement_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."procurement_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_po_line_changes" ADD CONSTRAINT "procurement_po_line_changes_po_line_id_procurement_po_lines_id_fk" FOREIGN KEY ("po_line_id") REFERENCES "public"."procurement_po_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_receipts" ADD CONSTRAINT "procurement_receipts_po_id_procurement_pos_id_fk" FOREIGN KEY ("po_id") REFERENCES "public"."procurement_pos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_receipts" ADD CONSTRAINT "procurement_receipts_po_line_id_procurement_po_lines_id_fk" FOREIGN KEY ("po_line_id") REFERENCES "public"."procurement_po_lines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "procurement_approvals_request_idx" ON "procurement_approvals" USING btree ("request_id","id");--> statement-breakpoint
CREATE INDEX "procurement_po_line_changes_line_idx" ON "procurement_po_line_changes" USING btree ("po_line_id");--> statement-breakpoint
CREATE INDEX "procurement_receipts_po_idx" ON "procurement_receipts" USING btree ("po_id");
--> statement-breakpoint
ALTER TABLE "procurement_approvals" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "procurement_receipts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "procurement_po_line_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- backfill (new columns only): an approval given before snapshots existed is recorded as it stands — approved metres = the lower of asked and supplier-confirmed (what has counted since Stage 3), approved rate = the selling rate.
-- An approval with no selling rate on record cannot be snapshotted: it is withdrawn and the history says so (ask the customer again).
INSERT INTO "procurement_approvals" ("request_id","version","event","metres","selling_rate","supplier_rate","reason","by","created_at")
  SELECT id, 1, 'invalidated', NULL, selling_rate, supplier_rate, 'earlier approval had no selling rate on record — ask the customer again', 'migration 0043', now() FROM "procurement_requests" WHERE customer_approved_at IS NOT NULL AND (selling_rate IS NULL OR selling_rate <= 0);--> statement-breakpoint
UPDATE "procurement_requests" SET customer_approved_at = NULL, customer_approved_by = NULL, customer_approval_note = 'Earlier approval had no selling rate on record — ask the customer again', approval_version = 1 WHERE customer_approved_at IS NOT NULL AND (selling_rate IS NULL OR selling_rate <= 0) AND po_id IS NULL;--> statement-breakpoint
UPDATE "procurement_requests" SET approved_metres = LEAST(metres, COALESCE(available_mtr, metres)), approved_rate = selling_rate, approval_version = 1 WHERE customer_approved_at IS NOT NULL;--> statement-breakpoint
INSERT INTO "procurement_approvals" ("request_id","version","event","metres","selling_rate","supplier_rate","reason","by","created_at")
  SELECT id, 1, 'approved', approved_metres, approved_rate, supplier_rate, 'recorded from the approval given before approval snapshots existed' , COALESCE(customer_approved_by,'unknown'), customer_approved_at FROM "procurement_requests" WHERE customer_approved_at IS NOT NULL AND approved_metres IS NOT NULL;--> statement-breakpoint
-- the guarantees, in the database itself
-- 1. a customer approval is exact: while a request is approved its approved metres (not above the metres asked) and approved rate (= selling rate) are on record, and changing the metres or the selling rate WITHOUT a fresh approval is refused ("do not silently reuse an old approval"); once on a purchase order they cannot change at all. Every update also bumps row_version (optimistic locking).
CREATE FUNCTION procurement_guard_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    NEW.row_version := OLD.row_version + 1;
    IF OLD.customer_approved_at IS NOT NULL AND NEW.customer_approved_at IS NOT DISTINCT FROM OLD.customer_approved_at
       AND (NEW.metres IS DISTINCT FROM OLD.metres OR NEW.selling_rate IS DISTINCT FROM OLD.selling_rate OR NEW.approved_metres IS DISTINCT FROM OLD.approved_metres OR NEW.approved_rate IS DISTINCT FROM OLD.approved_rate) THEN
      RAISE EXCEPTION 'the metres or the selling rate of an approved request changed: the customer approval must be invalidated and given again' USING ERRCODE = '23514';
    END IF;
    IF OLD.po_id IS NOT NULL AND NEW.po_id IS NOT DISTINCT FROM OLD.po_id AND (NEW.metres IS DISTINCT FROM OLD.metres OR NEW.selling_rate IS DISTINCT FROM OLD.selling_rate) THEN
      RAISE EXCEPTION 'the metres or the selling rate of a request on a purchase order cannot change' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.customer_approved_at IS NOT NULL THEN
    IF NEW.approved_metres IS NULL OR NEW.approved_metres <= 0 OR NEW.approved_metres > NEW.metres OR NEW.approved_rate IS DISTINCT FROM NEW.selling_rate THEN
      RAISE EXCEPTION 'a customer approval must record the approved metres (not more than asked) and the approved rate (= the selling rate)' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER procurement_guard_approval_trg BEFORE INSERT OR UPDATE ON "procurement_requests" FOR EACH ROW EXECUTE FUNCTION procurement_guard_approval();--> statement-breakpoint
-- 2. a purchase order line can never be for more than the customer approved or the supplier's latest confirmed availability; after the order it can only go down
CREATE FUNCTION procurement_guard_po_line() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r RECORD;
BEGIN
  IF NEW.request_id IS NULL THEN RETURN NEW; END IF;
  SELECT approved_metres, available_mtr INTO r FROM procurement_requests WHERE id = NEW.request_id;
  IF NOT FOUND THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN
    IF r.approved_metres IS NULL OR NEW.metres > r.approved_metres THEN
      RAISE EXCEPTION 'a purchase order line cannot be for more than the customer approved (% m)', r.approved_metres USING ERRCODE = '23514';
    END IF;
    IF r.available_mtr IS NOT NULL AND NEW.metres > r.available_mtr THEN
      RAISE EXCEPTION 'a purchase order line cannot be for more than the supplier confirmed (% m)', r.available_mtr USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.metres IS DISTINCT FROM OLD.metres THEN
    IF NEW.metres > OLD.metres THEN
      RAISE EXCEPTION 'an ordered quantity can only be reduced after the purchase order is placed' USING ERRCODE = '23514';
    END IF;
    IF r.available_mtr IS NOT NULL AND NEW.metres > r.available_mtr THEN
      RAISE EXCEPTION 'a purchase order line cannot be for more than the supplier confirmed (% m)', r.available_mtr USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER procurement_guard_po_line_trg BEFORE INSERT OR UPDATE ON "procurement_po_lines" FOR EACH ROW EXECUTE FUNCTION procurement_guard_po_line();--> statement-breakpoint
-- 3. purchase orders: row_version
CREATE FUNCTION procurement_po_version() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.row_version := OLD.row_version + 1;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER procurement_po_version_trg BEFORE UPDATE ON "procurement_pos" FOR EACH ROW EXECUTE FUNCTION procurement_po_version();--> statement-breakpoint
-- 4. the history tables are append-only (rows leave only when their parent request / PO is deleted, which cascades)
CREATE FUNCTION procurement_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN RETURN OLD; END IF;
  RAISE EXCEPTION '% is an append-only history — rows are never changed or deleted', TG_TABLE_NAME USING ERRCODE = '23514';
END $$;--> statement-breakpoint
CREATE TRIGGER procurement_approvals_append_only BEFORE UPDATE OR DELETE ON "procurement_approvals" FOR EACH ROW EXECUTE FUNCTION procurement_append_only();--> statement-breakpoint
CREATE TRIGGER procurement_receipts_append_only BEFORE UPDATE OR DELETE ON "procurement_receipts" FOR EACH ROW EXECUTE FUNCTION procurement_append_only();--> statement-breakpoint
CREATE TRIGGER procurement_po_line_changes_append_only BEFORE UPDATE OR DELETE ON "procurement_po_line_changes" FOR EACH ROW EXECUTE FUNCTION procurement_append_only();

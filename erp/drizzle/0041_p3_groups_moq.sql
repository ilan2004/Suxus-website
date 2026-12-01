CREATE TABLE "moq_exceptions" (
	"id" serial PRIMARY KEY NOT NULL,
	"group_key" text NOT NULL,
	"bulk_order_id" integer,
	"supplier_id" integer NOT NULL,
	"unit_key" text NOT NULL,
	"unit_label" text NOT NULL,
	"rule_id" integer,
	"moq_metres" numeric(12, 2) NOT NULL,
	"agreed_metres" numeric(12, 2) NOT NULL,
	"status" text DEFAULT 'agreement_recorded' NOT NULL,
	"supplier_agreed_by" text NOT NULL,
	"supplier_agreed_via" text NOT NULL,
	"supplier_agreed_on" date NOT NULL,
	"supplier_evidence" text NOT NULL,
	"recorded_by" text,
	"owner_decided_by" text,
	"owner_decided_at" timestamp with time zone,
	"owner_note" text,
	"po_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "moq_rules" (
	"id" serial PRIMARY KEY NOT NULL,
	"supplier_id" integer NOT NULL,
	"scope" text NOT NULL,
	"brand_name" text,
	"catalogue_version_id" integer,
	"quality" text,
	"fabric_code" text,
	"basis" text NOT NULL,
	"min_metres" numeric(12, 2) NOT NULL,
	"note" text,
	"active" boolean DEFAULT true NOT NULL,
	"created_by" text,
	"updated_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "procurement_pos" ADD COLUMN "bulk_order_id" integer;--> statement-breakpoint
ALTER TABLE "procurement_pos" ADD COLUMN "group_kind" text;--> statement-breakpoint
ALTER TABLE "procurement_pos" ADD COLUMN "group_key" text;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "bulk_order_id" integer;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "group_kind" text DEFAULT 'solo' NOT NULL;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "group_key" text;--> statement-breakpoint
ALTER TABLE "moq_exceptions" ADD CONSTRAINT "moq_exceptions_bulk_order_id_bulk_orders_id_fk" FOREIGN KEY ("bulk_order_id") REFERENCES "public"."bulk_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moq_exceptions" ADD CONSTRAINT "moq_exceptions_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moq_exceptions" ADD CONSTRAINT "moq_exceptions_rule_id_moq_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."moq_rules"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moq_exceptions" ADD CONSTRAINT "moq_exceptions_po_id_procurement_pos_id_fk" FOREIGN KEY ("po_id") REFERENCES "public"."procurement_pos"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moq_rules" ADD CONSTRAINT "moq_rules_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moq_rules" ADD CONSTRAINT "moq_rules_catalogue_version_id_catalogue_versions_id_fk" FOREIGN KEY ("catalogue_version_id") REFERENCES "public"."catalogue_versions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "moq_exceptions_group_idx" ON "moq_exceptions" USING btree ("group_key","supplier_id");--> statement-breakpoint
CREATE UNIQUE INDEX "moq_exceptions_open_idx" ON "moq_exceptions" USING btree ("group_key","supplier_id","unit_key") WHERE status in ('agreement_recorded','approved');--> statement-breakpoint
CREATE INDEX "moq_rules_supplier_idx" ON "moq_rules" USING btree ("supplier_id","active");--> statement-breakpoint
ALTER TABLE "procurement_pos" ADD CONSTRAINT "procurement_pos_bulk_order_id_bulk_orders_id_fk" FOREIGN KEY ("bulk_order_id") REFERENCES "public"."bulk_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD CONSTRAINT "procurement_requests_bulk_order_id_bulk_orders_id_fk" FOREIGN KEY ("bulk_order_id") REFERENCES "public"."bulk_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "moq_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "moq_exceptions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
-- backfill (new columns only): requests made before groups existed belong to their order / website order, otherwise to themselves alone
UPDATE "procurement_requests" SET "group_kind" = CASE WHEN "order_id" IS NOT NULL THEN 'order' WHEN "web_order_id" IS NOT NULL THEN 'web' ELSE 'solo' END, "group_key" = CASE WHEN "order_id" IS NOT NULL THEN 'order:' || "order_id" WHEN "web_order_id" IS NOT NULL THEN 'web:' || "web_order_id" ELSE 'solo:' || "id" END WHERE "group_key" IS NULL;--> statement-breakpoint
UPDATE "procurement_pos" p SET "group_key" = x.gk, "group_kind" = x.gkind FROM (SELECT l."po_id", CASE WHEN count(DISTINCT r."group_key") = 1 THEN min(r."group_key") ELSE 'legacy-mixed' END AS gk, CASE WHEN count(DISTINCT r."group_key") = 1 THEN min(r."group_kind") ELSE 'mixed' END AS gkind FROM "procurement_po_lines" l JOIN "procurement_requests" r ON r."id" = l."request_id" GROUP BY l."po_id") x WHERE p."id" = x."po_id" AND p."group_key" IS NULL;--> statement-breakpoint
-- the guarantee, in the database itself: a request never changes group, and requests of different groups (different schools, different Bulk Orders, individual orders) can never be on one purchase order
CREATE FUNCTION procurement_guard_group() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.group_key IS NOT NULL THEN
    IF NEW.group_key IS DISTINCT FROM OLD.group_key OR NEW.group_kind IS DISTINCT FROM OLD.group_kind OR (NEW.bulk_order_id IS NOT NULL AND NEW.bulk_order_id IS DISTINCT FROM OLD.bulk_order_id) THEN
      RAISE EXCEPTION 'the procurement group of a request cannot be changed (%)', OLD.group_key USING ERRCODE = '23514';
    END IF;
  END IF;
  IF NEW.po_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.po_id IS DISTINCT FROM OLD.po_id) THEN
    IF EXISTS (SELECT 1 FROM procurement_requests r WHERE r.po_id = NEW.po_id AND r.id <> NEW.id AND r.group_key IS DISTINCT FROM NEW.group_key) THEN
      RAISE EXCEPTION 'requests of different procurement groups (different schools / orders) cannot be on one purchase order' USING ERRCODE = '23514';
    END IF;
    IF EXISTS (SELECT 1 FROM procurement_pos p WHERE p.id = NEW.po_id AND p.group_key IS NOT NULL AND p.group_key <> 'legacy-mixed' AND p.group_key IS DISTINCT FROM NEW.group_key) THEN
      RAISE EXCEPTION 'this purchase order belongs to another procurement group' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END $$;--> statement-breakpoint
CREATE TRIGGER procurement_guard_group_trg BEFORE INSERT OR UPDATE ON "procurement_requests" FOR EACH ROW EXECUTE FUNCTION procurement_guard_group();

CREATE TABLE "corporate_orders" (
	"id" serial PRIMARY KEY NOT NULL,
	"order_no" text NOT NULL,
	"date" date NOT NULL,
	"company_name" text NOT NULL,
	"client_brand" text,
	"contact_person" text,
	"contact_phone" text,
	"billing_address" text,
	"gstin" text,
	"customer_id" integer,
	"item" text DEFAULT 'Shirt' NOT NULL,
	"rate" numeric(12, 2) DEFAULT 0 NOT NULL,
	"fabric_id" integer,
	"fabric_code" text,
	"metres_per_piece" numeric(12, 2) DEFAULT 0 NOT NULL,
	"embroidery_code" text,
	"delivery_date" date,
	"status" text DEFAULT 'Measuring' NOT NULL,
	"remarks" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "corporate_payments" (
	"id" serial PRIMARY KEY NOT NULL,
	"corporate_order_id" integer NOT NULL,
	"date" date NOT NULL,
	"amount" numeric(12, 2) NOT NULL,
	"mode" text DEFAULT 'Bank' NOT NULL,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "corporate_staff" (
	"id" serial PRIMARY KEY NOT NULL,
	"corporate_order_id" integer NOT NULL,
	"sl_no" integer NOT NULL,
	"staff_name" text NOT NULL,
	"phone" text,
	"designation" text,
	"item" text NOT NULL,
	"qty" integer DEFAULT 1 NOT NULL,
	"tag_no" text NOT NULL,
	"status" text DEFAULT 'Measured' NOT NULL,
	"ready_on" date,
	"collected_on" date,
	"collected_by" text,
	"ready_message_at" timestamp with time zone,
	"remarks" text,
	"wearer_id" integer,
	"cut_fabric_id" integer,
	"cut_metres" numeric(12, 2),
	"cut_emb_batch_id" integer,
	"cut_emb_qty" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "embroidered_pieces" (
	"id" serial PRIMARY KEY NOT NULL,
	"date" date NOT NULL,
	"design_code" text NOT NULL,
	"qty_received" integer NOT NULL,
	"rate" numeric(12, 2) DEFAULT 0 NOT NULL,
	"supplier" text,
	"qty_used" integer DEFAULT 0 NOT NULL,
	"remarks" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "corporate_orders" ADD CONSTRAINT "corporate_orders_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_orders" ADD CONSTRAINT "corporate_orders_fabric_id_fabrics_id_fk" FOREIGN KEY ("fabric_id") REFERENCES "public"."fabrics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_payments" ADD CONSTRAINT "corporate_payments_corporate_order_id_corporate_orders_id_fk" FOREIGN KEY ("corporate_order_id") REFERENCES "public"."corporate_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_staff" ADD CONSTRAINT "corporate_staff_corporate_order_id_corporate_orders_id_fk" FOREIGN KEY ("corporate_order_id") REFERENCES "public"."corporate_orders"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_staff" ADD CONSTRAINT "corporate_staff_wearer_id_wearers_id_fk" FOREIGN KEY ("wearer_id") REFERENCES "public"."wearers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "corporate_staff" ADD CONSTRAINT "corporate_staff_cut_fabric_id_fabrics_id_fk" FOREIGN KEY ("cut_fabric_id") REFERENCES "public"."fabrics"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "corporate_orders_no_idx" ON "corporate_orders" USING btree ("order_no");--> statement-breakpoint
CREATE INDEX "corporate_orders_status_idx" ON "corporate_orders" USING btree ("status");--> statement-breakpoint
CREATE INDEX "corporate_payments_order_idx" ON "corporate_payments" USING btree ("corporate_order_id");--> statement-breakpoint
CREATE INDEX "corporate_staff_order_idx" ON "corporate_staff" USING btree ("corporate_order_id");--> statement-breakpoint
CREATE INDEX "corporate_staff_phone_idx" ON "corporate_staff" USING btree ("phone");--> statement-breakpoint
CREATE INDEX "corporate_staff_status_idx" ON "corporate_staff" USING btree ("status");--> statement-breakpoint
CREATE UNIQUE INDEX "corporate_staff_tag_idx" ON "corporate_staff" USING btree ("tag_no");--> statement-breakpoint
-- First corporate order and the first batch of embroidered logo pieces (Sahim, 12 Dec 2026). Rate, fabric, contact,
-- billing address, GSTIN and delivery date are filled in on the screen.
INSERT INTO "counters" ("key", "value") VALUES ('CO', 1) ON CONFLICT ("key") DO UPDATE SET "value" = GREATEST("counters"."value", 1);--> statement-breakpoint
INSERT INTO "corporate_orders" ("order_no", "date", "company_name", "client_brand", "item", "embroidery_code", "status", "remarks", "created_by")
SELECT 'CO-0001', DATE '2026-12-12', 'PRO TRANS LOGISTIC LLP', 'Nesto', 'Driver uniform', 'PRO TRANS', 'Measuring',
  'Transport contractor for Nesto. Fabric from SUXUS stock, one rate for everyone. Staff come one by one for measurements; each collects his own uniform; the company pays the whole amount in one payment.', 'Setup'
WHERE NOT EXISTS (SELECT 1 FROM "corporate_orders" WHERE "order_no" = 'CO-0001');--> statement-breakpoint
INSERT INTO "embroidered_pieces" ("date", "design_code", "qty_received", "rate", "supplier", "remarks", "created_by")
SELECT DATE '2026-12-12', 'PRO TRANS', 10, 0, 'Blue Chip Computerised Embroidery, Chelembra', 'Logo pocket pieces for the PRO TRANS driver uniforms', 'Setup'
WHERE NOT EXISTS (SELECT 1 FROM "embroidered_pieces");

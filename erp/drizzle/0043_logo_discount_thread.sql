CREATE TABLE "thread_entries" (
	"id" serial PRIMARY KEY NOT NULL,
	"date" date NOT NULL,
	"kind" text NOT NULL,
	"cones" numeric(12, 2) NOT NULL,
	"rate" numeric(12, 2),
	"supplier" text,
	"remarks" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "corporate_orders" ADD COLUMN "logo_rate" numeric(12, 2) DEFAULT 40 NOT NULL;--> statement-breakpoint
ALTER TABLE "corporate_orders" ADD COLUMN "discount_type" text DEFAULT 'amount' NOT NULL;--> statement-breakpoint
ALTER TABLE "corporate_orders" ADD COLUMN "discount_value" numeric(12, 2) DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Embroidered logo pieces cost ₹30 each (batches entered without a rate)
UPDATE "embroidered_pieces" SET "rate" = 30 WHERE "rate" = 0;--> statement-breakpoint
-- "Embroidered logo" as an order item, ₹40 a piece (customer and bulk rate)
UPDATE "settings" SET "value" = jsonb_set("value", '{item}', ("value"->'item') || '["Embroidered logo"]'::jsonb)
  WHERE "key" = 'lists' AND jsonb_typeof("value"->'item') = 'array' AND NOT (("value"->'item') @> '["Embroidered logo"]'::jsonb);--> statement-breakpoint
INSERT INTO "stitching_prices" ("garment", "variant", "customer_rate", "bulk_rate", "active", "updated_by")
  SELECT 'Embroidered logo', '', 40, 40, true, 'setup'
  WHERE NOT EXISTS (SELECT 1 FROM "stitching_prices" WHERE "garment" = 'Embroidered logo');

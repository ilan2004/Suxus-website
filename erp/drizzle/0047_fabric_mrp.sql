ALTER TABLE "fabrics" ADD COLUMN "mrp" numeric(12, 2);--> statement-breakpoint
ALTER TABLE "fabrics" ADD COLUMN "mrp_source" text;--> statement-breakpoint
-- Items with a selling price get the automatic MRP (selling price + 20 %, rounded up to the next ₹10)
UPDATE "fabrics" SET "mrp" = CEIL("sale_rate" * 1.2 / 10) * 10, "mrp_source" = 'auto' WHERE "sale_rate" > 0 AND "mrp" IS NULL;

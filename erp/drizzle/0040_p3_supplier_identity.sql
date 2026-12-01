ALTER TABLE "catalogue_versions" ADD COLUMN "brand_name" text;--> statement-breakpoint
ALTER TABLE "catalogue_versions" ADD COLUMN "catalogue_name" text;--> statement-breakpoint
ALTER TABLE "catalogue_versions" ADD COLUMN "supplier_assignment" text DEFAULT 'unassigned' NOT NULL;--> statement-breakpoint
ALTER TABLE "catalogue_versions" ADD COLUMN "supplier_basis" text;--> statement-breakpoint
ALTER TABLE "procurement_po_lines" ADD COLUMN "catalogue_version_id" integer;--> statement-breakpoint
ALTER TABLE "procurement_po_lines" ADD COLUMN "brand_name" text;--> statement-breakpoint
ALTER TABLE "procurement_po_lines" ADD COLUMN "catalogue_name" text;--> statement-breakpoint
ALTER TABLE "procurement_po_lines" ADD COLUMN "quality" text;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "catalogue_version_id" integer;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "brand_name" text;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "catalogue_name" text;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD COLUMN "quality" text;--> statement-breakpoint
ALTER TABLE "suppliers" ADD COLUMN "code" text;--> statement-breakpoint
ALTER TABLE "procurement_po_lines" ADD CONSTRAINT "procurement_po_lines_catalogue_version_id_catalogue_versions_id_fk" FOREIGN KEY ("catalogue_version_id") REFERENCES "public"."catalogue_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD CONSTRAINT "procurement_requests_catalogue_version_id_catalogue_versions_id_fk" FOREIGN KEY ("catalogue_version_id") REFERENCES "public"."catalogue_versions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "suppliers_code_idx" ON "suppliers" USING btree ("code");
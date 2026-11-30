CREATE TABLE "catalogue_items" (
	"id" serial PRIMARY KEY NOT NULL,
	"record_id" text NOT NULL,
	"version_id" integer NOT NULL,
	"source_page" integer NOT NULL,
	"collection_name" text,
	"collection_code" text,
	"printed_identifier" text,
	"printed_identifier_raw" text,
	"identifier_type" text NOT NULL,
	"record_type" text,
	"verification_status" text,
	"image_key" text,
	"thumb_key" text,
	"image_sha256" text,
	"image_width" integer,
	"image_height" integer,
	"image_source" text DEFAULT 'handover' NOT NULL,
	"handover_image_key" text,
	"handover_sha256" text,
	"page_key" text,
	"review_flags" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"review_status" text DEFAULT 'pending' NOT NULL,
	"review_note" text,
	"reviewed_by" text,
	"reviewed_at" timestamp with time zone,
	"publication_status" text DEFAULT 'unpublished' NOT NULL,
	"order_enquiry_enabled" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalogue_source_pending" (
	"id" serial PRIMARY KEY NOT NULL,
	"source_pdf" text NOT NULL,
	"source_page" integer,
	"collection_name" text,
	"printed_identifier" text,
	"status" text NOT NULL,
	"developer_action" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "catalogue_versions" (
	"id" serial PRIMARY KEY NOT NULL,
	"supplier_id" integer,
	"supplier_name" text NOT NULL,
	"source_pdf" text NOT NULL,
	"version_label" text NOT NULL,
	"pdf_key" text,
	"page_count" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "catalogue_items" ADD CONSTRAINT "catalogue_items_version_id_catalogue_versions_id_fk" FOREIGN KEY ("version_id") REFERENCES "public"."catalogue_versions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "catalogue_versions" ADD CONSTRAINT "catalogue_versions_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "catalogue_items_record_idx" ON "catalogue_items" USING btree ("record_id");--> statement-breakpoint
CREATE INDEX "catalogue_items_version_idx" ON "catalogue_items" USING btree ("version_id");--> statement-breakpoint
CREATE INDEX "catalogue_items_review_idx" ON "catalogue_items" USING btree ("review_status");--> statement-breakpoint
CREATE UNIQUE INDEX "catalogue_items_approved_image_idx" ON "catalogue_items" USING btree ("image_sha256") WHERE review_status = 'approved';--> statement-breakpoint
CREATE UNIQUE INDEX "catalogue_versions_pdf_idx" ON "catalogue_versions" USING btree ("source_pdf");--> statement-breakpoint
ALTER TABLE "catalogue_versions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "catalogue_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "catalogue_source_pending" ENABLE ROW LEVEL SECURITY;

CREATE TABLE "procurement_po_lines" (
	"id" serial PRIMARY KEY NOT NULL,
	"po_id" integer NOT NULL,
	"request_id" integer,
	"fabric_code" text NOT NULL,
	"description" text,
	"metres" numeric(12, 2) NOT NULL,
	"rate" numeric(12, 2) NOT NULL,
	"amount" numeric(12, 2) NOT NULL
);
--> statement-breakpoint
CREATE TABLE "procurement_pos" (
	"id" serial PRIMARY KEY NOT NULL,
	"po_no" text NOT NULL,
	"supplier_id" integer,
	"supplier_name" text NOT NULL,
	"status" text DEFAULT 'placed' NOT NULL,
	"order_date" date NOT NULL,
	"expected_date" date,
	"received_date" date,
	"total" numeric(12, 2) DEFAULT 0 NOT NULL,
	"note" text,
	"cancelled_reason" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "procurement_requests" (
	"id" serial PRIMARY KEY NOT NULL,
	"req_no" text NOT NULL,
	"catalogue_item_id" integer,
	"fabric_code" text NOT NULL,
	"fabric_desc" text,
	"supplier_id" integer,
	"supplier_name" text NOT NULL,
	"metres" numeric(12, 2) NOT NULL,
	"customer_id" integer,
	"order_id" integer,
	"web_order_id" integer,
	"status" text DEFAULT 'pending' NOT NULL,
	"available_mtr" numeric(12, 2),
	"supplier_rate" numeric(12, 2),
	"moq_mtr" numeric(12, 2),
	"lead_days" integer,
	"supplier_ref" text,
	"confirmed_at" timestamp with time zone,
	"confirmed_via" text,
	"selling_rate" numeric(12, 2),
	"customer_approved_at" timestamp with time zone,
	"customer_approved_by" text,
	"customer_approval_note" text,
	"po_id" integer,
	"received_at" timestamp with time zone,
	"cancelled_reason" text,
	"note" text,
	"created_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "procurement_responses" (
	"id" serial PRIMARY KEY NOT NULL,
	"request_id" integer NOT NULL,
	"status" text NOT NULL,
	"available_mtr" numeric(12, 2),
	"supplier_rate" numeric(12, 2),
	"moq_mtr" numeric(12, 2),
	"lead_days" integer,
	"supplier_ref" text,
	"via" text,
	"note" text,
	"recorded_by" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "procurement_po_lines" ADD CONSTRAINT "procurement_po_lines_po_id_procurement_pos_id_fk" FOREIGN KEY ("po_id") REFERENCES "public"."procurement_pos"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_po_lines" ADD CONSTRAINT "procurement_po_lines_request_id_procurement_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."procurement_requests"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_pos" ADD CONSTRAINT "procurement_pos_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD CONSTRAINT "procurement_requests_catalogue_item_id_catalogue_items_id_fk" FOREIGN KEY ("catalogue_item_id") REFERENCES "public"."catalogue_items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD CONSTRAINT "procurement_requests_supplier_id_suppliers_id_fk" FOREIGN KEY ("supplier_id") REFERENCES "public"."suppliers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD CONSTRAINT "procurement_requests_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD CONSTRAINT "procurement_requests_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_requests" ADD CONSTRAINT "procurement_requests_web_order_id_web_orders_id_fk" FOREIGN KEY ("web_order_id") REFERENCES "public"."web_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "procurement_responses" ADD CONSTRAINT "procurement_responses_request_id_procurement_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."procurement_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "procurement_po_lines_po_idx" ON "procurement_po_lines" USING btree ("po_id");--> statement-breakpoint
CREATE INDEX "procurement_po_lines_code_idx" ON "procurement_po_lines" USING btree ("fabric_code");--> statement-breakpoint
CREATE UNIQUE INDEX "procurement_pos_no_idx" ON "procurement_pos" USING btree ("po_no");--> statement-breakpoint
CREATE INDEX "procurement_pos_supplier_idx" ON "procurement_pos" USING btree ("supplier_name");--> statement-breakpoint
CREATE UNIQUE INDEX "procurement_requests_no_idx" ON "procurement_requests" USING btree ("req_no");--> statement-breakpoint
CREATE INDEX "procurement_requests_status_idx" ON "procurement_requests" USING btree ("status");--> statement-breakpoint
CREATE INDEX "procurement_requests_order_idx" ON "procurement_requests" USING btree ("order_id");--> statement-breakpoint
CREATE INDEX "procurement_requests_code_idx" ON "procurement_requests" USING btree ("fabric_code");--> statement-breakpoint
CREATE INDEX "procurement_responses_request_idx" ON "procurement_responses" USING btree ("request_id");--> statement-breakpoint
ALTER TABLE "procurement_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "procurement_responses" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "procurement_pos" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "procurement_po_lines" ENABLE ROW LEVEL SECURITY;

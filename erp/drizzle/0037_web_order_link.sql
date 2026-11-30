ALTER TABLE "orders" ADD COLUMN "web_order_id" integer;--> statement-breakpoint
ALTER TABLE "web_orders" ADD COLUMN "country_iso" text;--> statement-breakpoint
ALTER TABLE "web_orders" ADD COLUMN "country_name" text;--> statement-breakpoint
ALTER TABLE "web_orders" ADD COLUMN "country_dial" text;--> statement-breakpoint
ALTER TABLE "web_orders" ADD COLUMN "order_id" integer;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_web_order_id_web_orders_id_fk" FOREIGN KEY ("web_order_id") REFERENCES "public"."web_orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "web_orders" ADD CONSTRAINT "web_orders_order_id_orders_id_fk" FOREIGN KEY ("order_id") REFERENCES "public"."orders"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_web_order_idx" ON "orders" USING btree ("web_order_id");--> statement-breakpoint
CREATE UNIQUE INDEX "web_orders_order_idx" ON "web_orders" USING btree ("order_id");
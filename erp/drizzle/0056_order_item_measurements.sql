CREATE TABLE "order_item_measurements" (
	"order_item_id" integer PRIMARY KEY NOT NULL,
	"measurement_id" integer NOT NULL
);
--> statement-breakpoint
ALTER TABLE "order_item_measurements" ADD CONSTRAINT "order_item_measurements_order_item_id_order_items_id_fk" FOREIGN KEY ("order_item_id") REFERENCES "public"."order_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_item_measurements" ADD CONSTRAINT "order_item_measurements_measurement_id_measurements_id_fk" FOREIGN KEY ("measurement_id") REFERENCES "public"."measurements"("id") ON DELETE cascade ON UPDATE no action;
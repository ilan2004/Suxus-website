CREATE TABLE "fabric_descriptions" (
	"key" text PRIMARY KEY NOT NULL,
	"brand" text NOT NULL,
	"description" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "fabrics" ADD COLUMN "item_description" text;--> statement-breakpoint
-- The Owner's two texts, saved per Brand / Quality (a text already written is left alone). Stock, cost, prices and bills are not touched.
INSERT INTO "fabric_descriptions" ("key", "brand", "description") VALUES
  ('dhyanu royal cotton', 'Dhyanu Royal Cotton', 'Fine cotton shirting, a step above our Premium Cotton. Smooth, breathable and comfortable for all-day wear. Suits office, function and everyday shirts. Sold as a shirt piece, or stitched to your measure at SUXUS.'),
  ('european pure linen 60 lea', 'European Pure Linen 60 Lea', '100% pure linen in a fine 60 lea yarn, both warp and weft. Light, breathable and comfortable in Kerala''s heat, and softer with every wash. Ideal for shirts and kurtas. Natural creasing is a mark of real linen. Sold by the metre, or stitched to your measure at SUXUS.')
ON CONFLICT ("key") DO NOTHING;

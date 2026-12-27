-- The Owner's text for the 25 lea linen suiting (LIN-032, LIN-046, LIN-047), saved per Brand / Quality. A text already written is
-- left alone. Stock, cost, prices and photos are not touched.
INSERT INTO "fabric_descriptions" ("key", "brand", "description") VALUES
  ('cool men color 100% pure linen 25 lea × 25 lea', 'Cool Men Color 100% Pure Linen 25 Lea × 25 Lea', '100% pure linen suiting in a heavier 25 lea yarn. Strong, breathable and well suited to trousers. Natural creasing is a mark of real linen. Sold by the metre, or stitched to your measure at SUXUS.')
ON CONFLICT ("key") DO NOTHING;

-- One-time update asked for by the Owner: LIN-036 to LIN-045 (Bill 1024, line "Ice Sweets Plain") become the collection
-- "European Pure Linen", with their new name, composition, type and shade. Stock, cost, prices and bills are not touched.
-- Only rows that still have the name and shade seen before the change are updated; anything edited since is left alone.
WITH done AS (
  UPDATE "fabrics" f
  SET "brand" = 'European Pure Linen 60 Lea', "composition" = '100% Linen (60 × 60 Lea)', "type" = 'Shirting', "shade" = v.new_shade,
      "collection" = 'European Pure Linen', "updated_at" = now()
  FROM (VALUES
    ('LIN-036', 'Mint Green', 'Pista Green'),
    ('LIN-037', 'Baby Pink', 'Peach Pink'),
    ('LIN-038', 'Black', 'Black'),
    ('LIN-039', 'Light Blue', 'Mint Green'),
    ('LIN-040', 'Biege', 'Beige'),
    ('LIN-041', 'Light Sky Blue', 'Aqua Blue'),
    ('LIN-042', 'Mint Green', 'Sea Green'),
    ('LIN-043', 'Light Grey', 'Light Grey'),
    ('LIN-044', 'Yellow', 'Lemon Yellow'),
    ('LIN-045', 'Powder Blue', 'Powder Blue')
  ) AS v(code, old_shade, new_shade)
  WHERE f."code" = v.code AND f."brand" = 'Ice Sweets Plain' AND f."shade" = v.old_shade
  RETURNING f."code"
)
INSERT INTO "audit_log" ("staff_name", "action", "entity", "summary")
SELECT 'System update', 'update', 'fabric', 'European Pure Linen: name, composition, type, shade and collection set on ' || string_agg("code", ', ' ORDER BY "code")
FROM done HAVING count(*) > 0;

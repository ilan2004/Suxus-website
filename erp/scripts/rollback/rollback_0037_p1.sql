-- ROLLBACK of migration 0037_web_order_link (ONLY if the code rollback alone is not enough — see the plan).
-- The old code ignores these columns, so a code rollback (Vercel Instant Rollback) is normally all that is needed.
-- Dropping the columns deletes: the website-order <-> stitching-order links and the saved country fields. Export them first (step 1).
BEGIN;
-- 1. keep a copy of what will be dropped
CREATE TABLE IF NOT EXISTS _rollback_0037_links AS
  SELECT w.id AS web_order_id, w.order_id, w.country_iso, w.country_name, w.country_dial, o.id AS orders_row_id, o.web_order_id AS orders_web_order_id
  FROM web_orders w FULL JOIN orders o ON o.web_order_id = w.id;
-- 2. undo, newest first
DROP INDEX IF EXISTS web_orders_order_idx;
DROP INDEX IF EXISTS orders_web_order_idx;
ALTER TABLE web_orders DROP CONSTRAINT IF EXISTS web_orders_order_id_orders_id_fk;
ALTER TABLE orders     DROP CONSTRAINT IF EXISTS orders_web_order_id_web_orders_id_fk;
ALTER TABLE web_orders DROP COLUMN IF EXISTS order_id, DROP COLUMN IF EXISTS country_iso, DROP COLUMN IF EXISTS country_name, DROP COLUMN IF EXISTS country_dial;
ALTER TABLE orders     DROP COLUMN IF EXISTS web_order_id;
-- 3. let drizzle re-apply 0037 later: remove its bookkeeping row (the last one, created by 0037)
DELETE FROM drizzle.__drizzle_migrations WHERE id = (SELECT max(id) FROM drizzle.__drizzle_migrations);
COMMIT;

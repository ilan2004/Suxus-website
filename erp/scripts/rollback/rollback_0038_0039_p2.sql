-- ROLLBACK of migrations 0038 and 0039 ONLY (supplier catalogue review + supplier procurement, release P2) — back to the state after 0037 (P1).
-- Use it ONLY if restoring the backup is not an option and the P2 code has been rolled back first (Vercel Instant Rollback): the P1 code does not use any of this.
-- (Do NOT use rollback_0038_0044_p2_p3.sql for a database that stops at 0039: that script assumes 0038 … 0044 and forgets the 7 newest migration rows.)
-- Both migrations only ADDED: 7 tables (catalogue_versions, catalogue_items, catalogue_source_pending, procurement_requests / responses / pos / po_lines) with their
-- indexes and foreign keys (all on the new tables). No existing table, function, trigger or data was changed, so this only DROPS what they created, plus the
-- two numbering counters (PO, PR) the procurement screens create the first time they are used.
-- SAFETY: it REFUSES to run when any of the 7 tables holds data (that data would be lost). To drop them anyway, first EXPORT them (pg_dump -t …), then:
--      SET rollback.force = 'yes';      (same session, before running this file)
-- It forgets exactly the two migration rows 0038 / 0039 (matched by their journal timestamp, never "the newest N"), so a later deploy re-applies them.
-- Everything runs in ONE transaction: any error = nothing changed.
BEGIN;
DO $$
DECLARE n bigint;
BEGIN
  IF coalesce(current_setting('rollback.force', true), '') <> 'yes' THEN
    SELECT (SELECT count(*) FROM procurement_requests) + (SELECT count(*) FROM procurement_responses) + (SELECT count(*) FROM procurement_pos) + (SELECT count(*) FROM procurement_po_lines)
         + (SELECT count(*) FROM catalogue_versions) + (SELECT count(*) FROM catalogue_items) + (SELECT count(*) FROM catalogue_source_pending) INTO n;
    IF n > 0 THEN
      RAISE EXCEPTION 'REFUSED: % procurement / catalogue rows exist. Export them first, then SET rollback.force = ''yes''; and run again.', n;
    END IF;
  END IF;
  IF (SELECT count(*) FROM drizzle.__drizzle_migrations WHERE created_at IN (1796015279417, 1796016992125)) <> 2 THEN
    RAISE EXCEPTION 'REFUSED: this database does not hold exactly the migrations 0038 and 0039 (expected 2 rows, found %).', (SELECT count(*) FROM drizzle.__drizzle_migrations WHERE created_at IN (1796015279417, 1796016992125));
  END IF;
  IF EXISTS (SELECT 1 FROM drizzle.__drizzle_migrations WHERE created_at > 1796016992125) THEN
    RAISE EXCEPTION 'REFUSED: migrations newer than 0039 are applied (P3). Use rollback_0038_0044_p2_p3.sql instead.';
  END IF;
END $$;
-- 1. the 7 tables, in one statement (they reference each other; every foreign key is on a table dropped here)
DROP TABLE IF EXISTS procurement_po_lines, procurement_responses, procurement_requests, procurement_pos, catalogue_items, catalogue_source_pending, catalogue_versions;
-- 2. numbering created at first use
DELETE FROM counters WHERE key IN ('PO', 'PR');
-- 3. let drizzle re-apply them later: forget exactly migrations 0038 and 0039
DELETE FROM drizzle.__drizzle_migrations WHERE created_at IN (1796015279417, 1796016992125);
COMMIT;

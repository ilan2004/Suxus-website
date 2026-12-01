-- ROLLBACK of migrations 0038 … 0044 (catalogue review + supplier procurement + MOQ) — back to the state after 0037.
-- ONLY if restoring the backup is not an option and the NEW code has been rolled back first (Vercel Instant Rollback): the old code does not use any of this.
-- The migrations were additive, so this only DROPS what they created:
--   12 tables (catalogue_versions, catalogue_items, catalogue_source_pending, procurement_requests / responses / pos / po_lines / approvals / receipts / po_line_changes, moq_rules, moq_exceptions)
--   5 functions + 7 triggers, suppliers.code (+ the two supplier masters the data fix created), the data-fix / numbering counters it added.
-- SAFETY: it REFUSES to run when any of those tables holds data (that data would be lost). To drop them anyway, first EXPORT them (pg_dump -t …), then:
--      SET rollback.force = 'yes';      (same session, before running this file)
-- Everything runs in ONE transaction: any error = nothing changed.
BEGIN;
DO $$
DECLARE n bigint;
BEGIN
  IF coalesce(current_setting('rollback.force', true), '') <> 'yes' THEN
    SELECT (SELECT count(*) FROM procurement_requests) + (SELECT count(*) FROM procurement_pos) + (SELECT count(*) FROM moq_rules) + (SELECT count(*) FROM moq_exceptions) + (SELECT count(*) FROM catalogue_items) INTO n;
    IF n > 0 THEN
      RAISE EXCEPTION 'REFUSED: % procurement / MOQ / catalogue rows exist. Export them first, then SET rollback.force = ''yes''; and run again.', n;
    END IF;
  END IF;
END $$;
-- 1. triggers, then functions
DROP TRIGGER IF EXISTS procurement_approvals_append_only ON procurement_approvals;
DROP TRIGGER IF EXISTS procurement_receipts_append_only ON procurement_receipts;
DROP TRIGGER IF EXISTS procurement_po_line_changes_append_only ON procurement_po_line_changes;
DROP TRIGGER IF EXISTS procurement_guard_po_line_trg ON procurement_po_lines;
DROP TRIGGER IF EXISTS procurement_po_version_trg ON procurement_pos;
DROP TRIGGER IF EXISTS procurement_guard_approval_trg ON procurement_requests;
DROP TRIGGER IF EXISTS procurement_guard_group_trg ON procurement_requests;
DROP FUNCTION IF EXISTS procurement_append_only();
DROP FUNCTION IF EXISTS procurement_guard_po_line();
DROP FUNCTION IF EXISTS procurement_po_version();
DROP FUNCTION IF EXISTS procurement_guard_approval();
DROP FUNCTION IF EXISTS procurement_guard_group();
-- 2. tables, children first (their indexes / constraints go with them)
DROP TABLE IF EXISTS procurement_receipts, procurement_po_line_changes, procurement_approvals, moq_exceptions, moq_rules, procurement_po_lines, procurement_responses, procurement_requests, procurement_pos, catalogue_source_pending, catalogue_items, catalogue_versions;
-- 3. the supplier masters + code column added by 0040 (only rows that carry a code were created by the data fix; the original suppliers are untouched)
-- (a supplier that the shop already uses — purchases, fabrics, payments … — is NEVER deleted, it only loses its code)
DELETE FROM suppliers s WHERE s.code IS NOT NULL
  AND NOT EXISTS (SELECT 1 FROM purchases x WHERE x.supplier_id = s.id) AND NOT EXISTS (SELECT 1 FROM fabrics x WHERE x.supplier_id = s.id)
  AND NOT EXISTS (SELECT 1 FROM fabric_stock_moves x WHERE x.supplier_id = s.id) AND NOT EXISTS (SELECT 1 FROM setup_expenses x WHERE x.supplier_id = s.id)
  AND NOT EXISTS (SELECT 1 FROM supplier_payments x WHERE x.supplier_id = s.id);
DROP INDEX IF EXISTS suppliers_code_idx;
ALTER TABLE suppliers DROP COLUMN IF EXISTS code;
-- 4. numbering + data-fix bookkeeping created by this work
DELETE FROM counters WHERE key IN ('PO', 'PR', 'fix:p3-supplier-identity');
-- 5. let drizzle re-apply them later: forget migrations 0038 … 0044 (the 7 newest rows)
DELETE FROM drizzle.__drizzle_migrations WHERE id IN (SELECT id FROM drizzle.__drizzle_migrations ORDER BY id DESC LIMIT 7);
COMMIT;

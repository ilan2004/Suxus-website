# SUXUS ERP — repository tests

Permanent tests for the ERP. They run against a **local** test copy of the database — never production (the harness refuses any non-local host).

## Unit tests (no database, no browser)
```bash
cd erp && npx tsx --test tests/unit/*.test.ts
```
Pure rules: supplier mapping (`src/lib/supplier-map.ts`), procurement rules (`src/lib/procurement-rules.ts`), order groups and MOQ (`src/lib/moq.ts`).

## End-to-end tests (real browser, real database)
Needs Playwright (global install) and a local Postgres.
```bash
# 1. a local test database: copy of a database that already has the P2/P3 data, migrated to the newest migration
tests/reset-test-db.sh <template_db> <test_db>
# 2. a production build of the app on it
ERP_SKIP_MIGRATIONS=1 DATABASE_URL=postgres://postgres:pw@127.0.0.1:5432/<test_db> npx next build
DATABASE_URL=postgres://postgres:pw@127.0.0.1:5432/<test_db> ERP_SECRET=local_test_secret_local_test_secret CATALOGUE_MEDIA_URL=http://localhost:3601 npx next start -p 3500
# 3. run a suite FROM A SCRATCH DIRECTORY (screenshots and result files are written to the current directory)
export TEST_DATABASE_URL=postgres://postgres:pw@127.0.0.1:5432/<test_db> TEST_BASE_URL=http://localhost:3500
node /path/to/erp/tests/e2e/stage1-supplier-identity.js
```
`TEST_USER` / `TEST_PIN` choose the owner login of the test copy. `TEST_BASE_URL_OLD` (optional) points at a build running on a database
WITHOUT the newest migration, to prove the new code degrades safely there.

| Suite | What it proves |
|---|---|
| `e2e/stage1-supplier-identity.js` | Supplier master + approved mapping (old → Shree Uniforms, Erode; new → AMCOR, Manjeri; Accord pending), supplier IDs everywhere, brand ≠ supplier, same code under another quality stays separate, audit trail, old-database safety |
| `e2e/stage2-groups-moq.js` | Order groups and MOQ: every school Bulk Order is its own group; different schools — and different Bulk Orders of one school — are never combined (for MOQ or on one PO; refused by the screen, the server AND a database trigger); per-quality / per-shade configurable MOQ; "MOQ Not Set"; individual orders not forced into MOQ; below-MOQ blocked unless supplier agreement + owner approval are both recorded; owner-only approval |
| `e2e/stage3-moq-total.js` | MOQ on the TOTAL committed quantity: only supplier-confirmed + customer-approved quantities count (lower of the two); splitting a Bulk Order into POs cannot bypass MOQ; cancel / approval-withdrawal guard after a PO exists (blocked unless supplier agreement + owner approval); MOQ Not Set blocks school Bulk Order POs (individual orders never blocked); "No MOQ required" and rule deletion are owner-only — partner and staff refused by the server (replayed requests); staff view-only |
| `e2e/stage4-approvals-supply-receipts.js` | Customer approval snapshots (exact metres + rate, versions, history, DB trigger refuses silent reuse); supplier availability reductions (approval withdrawn, PO shortfall flagged, amend needs supplier re-confirmation + customer re-approval, never above the latest confirmation); cancellation permissions + mandatory reasons; staff record / owner-partner confirm receipts; supplier PO print has only coded instructions and no customer / school names / free text; sentinel supplier + selling rates absent from staff HTML and RSC payloads; concurrency (parallel cancels vs MOQ, parallel POs, parallel confirm, stale screen) |
| `e2e/p3-workflow-regression.js` | ask → answer → customer OK → PO → receive / cancel, stale confirmation, staff permissions, stock untouched |

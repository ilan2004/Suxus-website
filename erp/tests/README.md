# SUXUS ERP — repository tests

## `npm test` — the complete suite (local databases only)
```bash
export PGBASE=postgres://postgres:pw@127.0.0.1:5432      # local Postgres (the runner refuses anything else)
export TEST_TEMPLATE_DB=<local db with the P2 catalogue data + earlier orders>        # required for the browser suites
export TEST_UPGRADE_DBS=<older local databases, comma list>                           # upgrade tests (SKIPPED when unset)
export TEST_MEDIA_DIR=<folder holding swatches/thumb/…>                               # P2 pictures (P2 SKIPPED when unset)
export TEST_RELEASE_SRC=<local db in the PRODUCTION state, e.g. migrated to main's newest migration>  # release rehearsal (SKIPPED when unset)
export TEST_OLD_DB=<a local db at an older migration>                                 # old-database safety check (SKIPPED when unset)
npm test                      # typecheck · unit · migrations (fresh + upgrades) · build · all e2e suites · summary
npm test -- --only=unit       # one step    (npm run test:unit = unit tests only, no database)
```
Exit code: `0` everything passed · `1` a failure · `2` nothing failed but steps were SKIPPED (the summary lists every FAIL and every SKIP).
Every browser suite runs on its OWN fresh copy of `TEST_TEMPLATE_DB`, migrated to the newest migration, against a production build.
Playwright must be installed globally (it is not a project dependency).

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
| `e2e/stage5-moq-at-risk.js` | A supplier cut after the PO takes the group below MOQ: PO flagged "Shortfall / MOQ at risk"; only owner / partner can resolve; supplier's updated confirmation + reason + customer re-approval recorded; going ahead below MOQ needs the owner's approval with a reason; final receipt confirmation refused until resolved; audit trail; shortfall block + amend |
| `e2e/stage5-permissions.js` | Permission matrix by server-side replay (staff refused, partner / owner allowed) for price approval and purchase orders; page access; the partner as the positive control for rate visibility |
| `e2e/p1-regression.js` | P1: website order → stitching order, manual orders, measurements, job slips (ported from the release test run) |
| `e2e/p2-regression.js` | P2: catalogue review, approvals, publishing flags, thumbnails, staff view (needs the media pictures) |
| `db/release-rehearsal.js` | Release rehearsal on a copy of the production-like database: pg_dump backup restores identically; upgrade 0037 → newest (timed, only additions, every old table byte-identical); rollback scripts (`scripts/rollback/`) restore the exact old schema and data, refuse while data exists; the upgrade can be run again |
| `e2e/po-pdf.js` | The real supplier purchase-order PDF (Chromium print → `pdftotext`, needs poppler): no customer / school / group names, no free-text note, no selling rate; page image written for inspection |
| `e2e/stage6-release-review-probes.js` | Release-review edge cases of the MOQ-at-risk workflow: MOQ rule raised / deleted after a PO, approved exceptions keep the owner's record and cannot be withdrawn after the PO closed |
| `e2e/stage7-text-redaction.js` | Free-text fields (request / answer / approval notes, reasons, cancellation reasons, PO-line-change reasons, receipt notes, MOQ exception evidence + owner notes, rule notes, no-MOQ evidence): sentinel text in every field; owner + partner receive them, STAFF receives none in any page or RSC payload |
| `db/migrations.js` | Fresh empty database migrated 0000 → newest (each migration once, triggers / constraints / indexes present, idempotent, no Drizzle schema drift) and upgrades from older databases (data intact, idempotent) |
| `e2e/p3-workflow-regression.js` | ask → answer → customer OK → PO → receive / cancel, stale confirmation, staff permissions, stock untouched |

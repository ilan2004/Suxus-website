/**
 * Migration tests (LOCAL Postgres only — refuses anything else).
 *   fresh : an EMPTY database is migrated 0000 → newest in sequence; every migration applied once, nothing pending, no schema drift,
 *           the guard triggers / tables / constraints exist; running the migration again changes nothing.
 *   upgrade: each older database in TEST_UPGRADE_DBS (comma list of database names) is COPIED, migrated to the newest, and its data must be intact
 *           (row counts of every pre-existing table unchanged, apart from tables the data fixes legitimately fill); the migration is idempotent.
 * usage: node tests/db/migrations.js            (PGBASE=postgres://user:pw@127.0.0.1:5432, TEST_UPGRADE_DBS=old18,m7,...)
 */
const { execSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const PG = process.env.PGBASE || "postgres://postgres:pw@127.0.0.1:5432";
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(PG + "/")) { console.error(`REFUSED: PGBASE must be a local Postgres (${PG.replace(/:[^:@]*@/, ":***@")})`); process.exit(2); }
const ROOT = path.join(__dirname, "..", "..");
const psql = (db, sql) => execSync(`psql "${PG}/${db}" -At -v ON_ERROR_STOP=1`, { input: sql, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
const R = [];
const check = (n, c, i = "") => { R.push([c ? "PASS" : "FAIL", n, i]); console.log(c ? "PASS" : "FAIL", n, i === "" ? "" : `— ${String(i).slice(0, 200)}`); };
const migrate = (db) => { const r = spawnSync("npx", ["tsx", "scripts/migrate.ts"], { cwd: ROOT, env: { ...process.env, DATABASE_URL: `${PG}/${db}` }, encoding: "utf8" }); return { ok: r.status === 0, out: (r.stdout || "") + (r.stderr || "") }; };
const journal = JSON.parse(fs.readFileSync(path.join(ROOT, "drizzle/meta/_journal.json"), "utf8")).entries;
const sqlFiles = fs.readdirSync(path.join(ROOT, "drizzle")).filter((f) => f.endsWith(".sql")).length;
const applied = (db) => Number(psql(db, "select count(*) from drizzle.__drizzle_migrations"));
const drop = (db) => psql("postgres", `drop database if exists "${db}"`);
// tables the data fixes / migrations legitimately add rows to
const MAY_GROW = new Set(["suppliers", "counters", "audit_log", "procurement_approvals", "settings", "order_item_fabrics"]); // order_item_fabrics: the older data fix item-fabric-from-bill fills it from existing bills
const counts = (db) => { const t = psql(db, "select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1").split("\n").filter(Boolean); const o = {}; for (const x of t) o[x] = Number(psql(db, `select count(*) from "${x}"`)); return o; };

(async () => {
  /* ── fresh database, migrated in sequence ── */
  const F = `t_fresh_${process.pid}`;
  drop(F); psql("postgres", `create database "${F}"`);
  const m1 = migrate(F);
  check("M-01 an EMPTY database migrates 0000 → newest without error", m1.ok, m1.ok ? "" : m1.out.slice(-300));
  check(`M-02 every migration was applied exactly once (journal ${journal.length}, .sql files ${sqlFiles}, applied ${applied(F)})`, applied(F) === journal.length && sqlFiles === journal.length);
  check("M-03 the newest migration is the journal's last", /0044|./.test(journal[journal.length - 1].tag) && m1.out.includes(journal[journal.length - 1].tag), journal[journal.length - 1].tag);
  const need = { tables: ["procurement_requests", "procurement_pos", "procurement_po_lines", "moq_rules", "moq_exceptions", "procurement_approvals", "procurement_receipts", "procurement_po_line_changes", "suppliers"], triggers: ["procurement_guard_group_trg", "procurement_guard_approval_trg", "procurement_guard_po_line_trg", "procurement_po_version_trg", "procurement_approvals_append_only", "procurement_receipts_append_only", "procurement_po_line_changes_append_only"], constraints: ["moq_rules_min_or_none", "moq_rules_no_moq_evidence", "moq_exceptions_after_po_reason"], indexes: ["moq_exceptions_open_idx", "suppliers_code_idx"] };
  const have = (sql, names) => names.filter((n) => psql(F, sql.replace("?", n)) === "0");
  const miss = [...have("select count(*) from information_schema.tables where table_name='?'", need.tables), ...have("select count(*) from pg_trigger where tgname='?'", need.triggers), ...have("select count(*) from pg_constraint where conname='?'", need.constraints), ...have("select count(*) from pg_indexes where indexname='?'", need.indexes)];
  check("M-04 all procurement tables, guard triggers, CHECK constraints and unique indexes exist", miss.length === 0, miss.join(", "));
  const before = counts(F);
  const m2 = migrate(F);
  check("M-05 running the migration again is a no-op (idempotent)", m2.ok && applied(F) === journal.length && JSON.stringify(counts(F)) === JSON.stringify(before), m2.ok ? "" : m2.out.slice(-200));
  const dr = spawnSync("npx", ["drizzle-kit", "generate", "--name", "qa_drift_check"], { cwd: ROOT, env: { ...process.env, DATABASE_URL: `${PG}/${F}` }, encoding: "utf8" });
  const drifted = fs.readdirSync(path.join(ROOT, "drizzle")).filter((f) => /qa_drift_check/.test(f));
  for (const f of drifted) fs.rmSync(path.join(ROOT, "drizzle", f));
  check("M-06 no schema drift: the Drizzle schema equals the migrations (drizzle-kit has nothing to generate)", /No schema changes/.test((dr.stdout || "") + (dr.stderr || "")) && drifted.length === 0);
  drop(F);

  /* ── upgrades from older databases ── */
  const list = (process.env.TEST_UPGRADE_DBS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!list.length) console.log("SKIP upgrade tests — set TEST_UPGRADE_DBS=<db names> (older local copies) to run them");
  let i = 0;
  for (const src of list) {
    i++;
    const T = `t_up_${process.pid}_${i}`;
    try {
      const from = applied(src), cb = counts(src);
      drop(T); psql("postgres", `create database "${T}" template "${src}"`);
      const m = migrate(T);
      const ca = counts(T);
      const lost = Object.keys(cb).filter((t) => !MAY_GROW.has(t) && ca[t] !== cb[t]).map((t) => `${t} ${cb[t]}→${ca[t]}`);
      const shrunk = Object.keys(cb).filter((t) => MAY_GROW.has(t) && ca[t] < cb[t]).map((t) => `${t} ${cb[t]}→${ca[t]}`);
      check(`U-${String(i).padStart(2, "0")} upgrade ${src}: ${from} → ${applied(T)} migrations, no error, ${Object.keys(cb).length} tables`, m.ok && applied(T) === journal.length, m.ok ? "" : m.out.slice(-300));
      check(`U-${String(i).padStart(2, "0")}b upgrade ${src}: data intact (every pre-existing table has the same number of rows)`, lost.length === 0 && shrunk.length === 0, [...lost, ...shrunk].join(", "));
      const m2b = migrate(T);
      check(`U-${String(i).padStart(2, "0")}c upgrade ${src}: second run changes nothing`, m2b.ok && applied(T) === journal.length);
    } catch (e) { check(`U-${String(i).padStart(2, "0")} upgrade ${src}`, false, String(e.message || e).slice(0, 300)); }
    finally { try { drop(T); } catch {} }
  }
  const fail = R.filter((r) => r[0] === "FAIL").length;
  console.log(`\n${R.length - fail} pass / ${R.length}${list.length ? "" : " (upgrade tests skipped)"}`);
  fs.writeFileSync("migration-results.json", JSON.stringify(R, null, 1));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

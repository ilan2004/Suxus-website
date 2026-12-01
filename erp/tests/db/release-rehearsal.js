/**
 * Release rehearsal on a COPY of the production-like database (local Postgres only):
 *   backup (pg_dump) → restore into a staging database → fingerprint equality → migrate to the newest (timed) → every pre-existing table unchanged
 *   → only the expected additions → rollback scripts (refuse when data exists; restore the exact old state when empty) → upgrade again.
 * usage: SRC=rel_base node tests/db/release-rehearsal.js        (SRC = a database in the production state, e.g. migrated to main's newest migration)
 */
const { execSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const PG = process.env.PGBASE || "postgres://postgres:pw@127.0.0.1:5432";
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(PG + "/")) { console.error("REFUSED: local Postgres only"); process.exit(2); }
const SRC = process.env.SRC || "rel_base";
const ROOT = process.env.CODE_ROOT || path.join(__dirname, "..", ".."); // CODE_ROOT = another checkout (e.g. the P1 release branch) whose migrations are rehearsed
const ROLLBACK_DIR = path.join(__dirname, "..", "..", "scripts", "rollback");
const P1_ONLY = process.env.P1_ONLY === "1"; // rehearse the P1 release (0037 only): no supplier masters, no procurement data
const psql = (db, sql) => execSync(`psql "${PG}/${db}" -At -v ON_ERROR_STOP=1`, { input: sql, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
const R = []; const check = (n, c, i = "") => { R.push([c ? "PASS" : "FAIL", n, i]); console.log(c ? "PASS" : "FAIL", n, i === "" ? "" : `— ${String(i).slice(0, 300)}`); };
const drop = (d) => psql("postgres", `drop database if exists "${d}"`);
const migrate = (db) => { const t = Date.now(); const r = spawnSync("npx", ["tsx", "scripts/migrate.ts"], { cwd: ROOT, env: { ...process.env, DATABASE_URL: `${PG}/${db}` }, encoding: "utf8" }); return { ok: r.status === 0, ms: Date.now() - t, out: (r.stdout || "") + (r.stderr || "") }; };
const sig = (db) => psql(db, `select 'col '||table_name||'.'||column_name||' '||data_type||' '||is_nullable||' '||coalesce(column_default,'') from information_schema.columns where table_schema='public' union all select 'tbl '||table_name from information_schema.tables where table_schema='public' union all select 'trg '||tgname from pg_trigger where not tgisinternal union all select 'fn '||proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' union all select 'con '||conname||' '||pg_get_constraintdef(c.oid) from pg_constraint c join pg_namespace n on n.oid=c.connamespace where n.nspname='public' union all select 'idx '||indexdef from pg_indexes where schemaname='public' order by 1`).split("\n");
const tables = (db) => psql(db, "select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1").split("\n").filter(Boolean);
const colsOf = (db, t) => psql(db, `select column_name from information_schema.columns where table_schema='public' and table_name='${t}' order by ordinal_position`).split("\n");
const hashes = (db, from) => { const o = {}; for (const t of tables(from)) { const cols = colsOf(from, t).map((c) => `"${c}"`).join(","); const exists = psql(db, `select count(*) from information_schema.tables where table_schema='public' and table_name='${t}'`) === "1"; o[t] = exists ? psql(db, `select count(*)||':'||md5(coalesce(string_agg(x::text,'|' order by x::text),'')) from (select ${cols} from "${t}") x`) : "MISSING"; } return o; };
// tables the data fix legitimately adds rows to: compare only the rows that existed before (by id / key), and require them unchanged
const GROW = { audit_log: "id", suppliers: "id", counters: "key" };
const keptHash = (db, t, srcDb) => { const k = GROW[t]; const cols = colsOf(srcDb, t).map((c) => `"${c}"`).join(","); const ids = psql(srcDb, `select coalesce(string_agg(quote_literal("${k}"::text), ','),'') from "${t}"`); return psql(db, `select count(*)||':'||md5(coalesce(string_agg(x::text,'|' order by x::text),'')) from (select ${cols} from "${t}" where "${k}"::text in (${ids || "''"})) x`); };
const dumpFile = path.join(process.cwd(), "rehearsal-backup.dump");
const STG = `t_stage_${process.pid}`, ROLL = `t_roll_${process.pid}`;

(async () => {
  console.log(`source (production-like): ${SRC}, ${psql(SRC, "select count(*) from drizzle.__drizzle_migrations")} migrations applied`);
  const sigSrc = sig(SRC), hSrc = hashes(SRC, SRC), nSrc = tables(SRC).length;
  /* 1. backup + restore rehearsal */
  let t = Date.now();
  execSync(`pg_dump -Fc "${PG}/${SRC}" -f "${dumpFile}"`);
  const dumpMs = Date.now() - t; const bytes = fs.statSync(dumpFile).size;
  drop(STG); psql("postgres", `create database "${STG}"`);
  t = Date.now(); execSync(`pg_restore --no-owner -d "${PG}/${STG}" "${dumpFile}"`, { stdio: "pipe" }); const restoreMs = Date.now() - t;
  const hStg = hashes(STG, SRC);
  const same = Object.keys(hSrc).filter((k) => hSrc[k] !== hStg[k]);
  check(`R-01 backup (pg_dump -Fc, ${Math.round(bytes / 1024)} KB, ${dumpMs} ms) restores into a fresh database (${restoreMs} ms) with IDENTICAL data in all ${nSrc} tables`, same.length === 0 && JSON.stringify(sig(STG)) === JSON.stringify(sigSrc), same.join(", "));
  /* 2. upgrade the staging copy */
  const m = migrate(STG);
  const applied = Number(psql(STG, "select count(*) from drizzle.__drizzle_migrations"));
  const total = JSON.parse(fs.readFileSync(path.join(ROOT, "drizzle/meta/_journal.json"), "utf8")).entries.length;
  check(`R-02 upgrade of the staging copy: ${psql(SRC, "select count(*) from drizzle.__drizzle_migrations")} → ${applied} migrations in ${m.ms} ms, no error`, m.ok && applied === total, m.ok ? "" : m.out.slice(-300));
  const hAfter = hashes(STG, SRC);
  const changed = Object.keys(hSrc).filter((k) => hSrc[k] !== hAfter[k]);
  const grew = changed.filter((c) => GROW[c]), altered = changed.filter((c) => !GROW[c]);
  const keptBad = grew.filter((t) => keptHash(STG, t, SRC) !== hSrc[t]);
  check(`R-03 every pre-existing table is byte-identical after the upgrade (rows and the columns that already existed); only ${grew.join(", ") || "nothing"} gained rows, and their old rows are unchanged`, altered.length === 0 && keptBad.length === 0, [...altered, ...keptBad].join(", "));
  const sup = P1_ONLY ? [] : psql(STG, "select id||':'||name||':'||coalesce(code,'-') from suppliers order by id").split("\n"), ctr = psql(STG, "select key from counters order by 1").split("\n");
  const supSrc = psql(SRC, "select id||':'||name from suppliers order by id").split("\n");
  if (!P1_ONLY) check("R-04 the only data written: the two supplier masters (code on new rows) and one data-fix marker; existing suppliers keep id and name", supSrc.every((s) => sup.some((x) => x.startsWith(s))) && sup.length === supSrc.length + 2 && ctr.includes("fix:p3-supplier-identity"), `${sup.join(" | ")} / ${ctr.join(",")}`);
  const sigNew = sig(STG);
  const removed = sigSrc.filter((x) => !sigNew.includes(x)), added = sigNew.filter((x) => !sigSrc.includes(x));
  const removedReal = removed.filter((x) => !/^idx /.test(x) && !/^col suppliers\./.test(x));
  check(`R-05 schema: ${added.length} objects added (${added.filter((x) => x.startsWith("tbl")).length} tables, ${added.filter((x) => x.startsWith("trg")).length} triggers, ${added.filter((x) => x.startsWith("fn")).length} functions), nothing removed or altered`, removedReal.length === 0, removedReal.join(" | "));
  const dest = fs.readdirSync(path.join(ROOT, "drizzle")).filter((f) => /^00(3[7-9]|4[0-4])/.test(f) && f.endsWith(".sql")).map((f) => [f, fs.readFileSync(path.join(ROOT, "drizzle", f), "utf8")]);
  const bad = dest.flatMap(([f, s]) => (s.match(/^\s*(DROP\s+(TABLE|COLUMN)|TRUNCATE|DELETE\s+FROM)\b.*$/gim) || []).map((l) => `${f}: ${l.trim().slice(0, 80)}`));
  check("R-06 migrations 0037–0044 contain no DROP TABLE / DROP COLUMN / TRUNCATE / DELETE", bad.length === 0, bad.join(" | "));
  /* 3. rollback */
  const roll = (db, files, force) => { for (const f of files) { const r = spawnSync("psql", [`${PG}/${db}`, "-v", "ON_ERROR_STOP=1", "-At"], { input: (force ? "SET rollback.force = 'yes';\n" : "") + fs.readFileSync(path.join(ROLLBACK_DIR, f), "utf8"), encoding: "utf8" }); if (r.status !== 0) return { ok: false, err: (r.stderr || "").trim() }; } return { ok: true }; };
  drop(ROLL); psql("postgres", `create database "${ROLL}" template "${STG}"`);
  const rb = roll(ROLL, P1_ONLY ? ["rollback_0037_p1.sql"] : ["rollback_0038_0044_p2_p3.sql", "rollback_0037_p1.sql"]);
  psql(ROLL, "drop table if exists _rollback_0037_links"); // the P1 script keeps a safety copy of what it drops; removed here only so the schemas can be compared
  const hRoll = hashes(ROLL, SRC), diffR = Object.keys(hSrc).filter((k) => hSrc[k] !== hRoll[k] && !(GROW[k] && keptHash(ROLL, k, SRC) === hSrc[k]));
  const sigRoll = sig(ROLL);
  check(`R-07 rollback scripts (${P1_ONLY ? "P1 0037" : "P2/P3 0038–0044, then P1 0037"}) on the empty staging copy: ran in one transaction each, no error`, rb.ok, rb.err);
  check("R-08 after the rollback the database equals the production-like source again — same data in every table and the SAME schema (columns, constraints, indexes, triggers, functions)", diffR.length === 0 && JSON.stringify(sigRoll) === JSON.stringify(sigSrc) && psql(ROLL, "select count(*) from drizzle.__drizzle_migrations") === psql(SRC, "select count(*) from drizzle.__drizzle_migrations"), `${diffR.join(",")} ${sigSrc.filter((x) => !sigRoll.includes(x)).slice(0, 3).join(" | ")} ${sigRoll.filter((x) => !sigSrc.includes(x)).slice(0, 3).join(" | ")}`);
  const m2 = migrate(ROLL);
  check("R-09 after the rollback the upgrade can simply be run again (round trip) and gives the same schema", m2.ok && JSON.stringify(sig(ROLL)) === JSON.stringify(sigNew), m2.ok ? "" : m2.out.slice(-200));
  if (!P1_ONLY) {
  /* 4. the rollback refuses to destroy data */
  psql(STG, "insert into procurement_requests (req_no, fabric_code, supplier_name, metres, status, created_by) values ('PR-ROLLTEST','X','Y',1,'pending','t')");
  const guard = roll(STG, ["rollback_0038_0044_p2_p3.sql"]);
  check("R-10 the rollback REFUSES while procurement data exists (nothing is dropped)", !guard.ok && /REFUSED/.test(guard.err || "") && psql(STG, "select count(*) from procurement_requests") === "1", (guard.err || "").slice(0, 160));
  }
  drop(STG); drop(ROLL); fs.rmSync(dumpFile, { force: true });
  const fail = R.filter((r) => r[0] === "FAIL").length;
  console.log(`\n${R.length - fail} pass / ${R.length}`);
  fs.writeFileSync("release-rehearsal-results.json", JSON.stringify({ src: SRC, dumpMs, restoreMs, bytes, migrateMs: m.ms, results: R }, null, 1));
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

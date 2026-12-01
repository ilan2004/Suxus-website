#!/usr/bin/env node
/**
 * `npm test` — the complete SUXUS ERP test suite, on LOCAL databases only (the harness refuses anything else):
 *   1 typecheck · 2 unit tests · 3 migrations on a fresh database + upgrades from older databases · 4 production build ·
 *   5 end-to-end suites in a real browser: P3 stages 1-5 + permission matrix (one fresh copy), P3 workflow regression (clean procurement),
 *     P1 regression and P2 regression (fresh copies of the P2 data) · 6 a summary that lists every FAIL and every SKIP.
 *
 * Needs: a local Postgres (PGBASE, default postgres://postgres:pw@127.0.0.1:5432), Playwright (global install), psql, and
 *   TEST_TEMPLATE_DB   a local database that already holds the P2 catalogue data + earlier orders (migrated to ANY version; the suite migrates its copies)
 *   TEST_UPGRADE_DBS   comma list of older local databases for the upgrade tests (optional but reported as SKIP when absent)
 *   TEST_MEDIA_DIR     a directory with the catalogue swatch pictures (…/swatches/thumb/…) for P2 — served on 127.0.0.1:3601 (optional: P2 is SKIPPED without it)
 *   TEST_OLD_DB        a local database one or more migrations behind (optional: the old-database safety check is SKIPPED without it)
 * Options:  --only=<step substring>   run only the matching steps      --keep   leave the temporary databases
 * Exit code: 0 all passed · 1 a failure · 2 nothing failed but something was SKIPPED (incomplete)
 */
const { spawnSync, spawn, execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const http = require("node:http");

const ROOT = path.join(__dirname, "..");
const PG = process.env.PGBASE || "postgres://postgres:pw@127.0.0.1:5432";
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(PG + "/")) { console.error("REFUSED: PGBASE must be a local Postgres"); process.exit(2); }
const only = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7);
const keep = process.argv.includes("--keep");
const TEMPLATE = process.env.TEST_TEMPLATE_DB || "";
const UPGRADES = process.env.TEST_UPGRADE_DBS || "";
const MEDIA = process.env.TEST_MEDIA_DIR || "";
const OLD = process.env.TEST_OLD_DB || "";
const SCRATCH = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "suxus-test-"));
const PORT = 3500, OLD_PORT = 3501, MEDIA_PORT = 3601;
const results = [];
const note = (step, status, detail = "") => { results.push({ step, status, detail }); console.log(`\n=== ${status}  ${step}${detail ? `  — ${detail}` : ""}`); };
const want = (s) => !only || s.toLowerCase().includes(only.toLowerCase());
const psql = (db, sql) => execSync(`psql "${PG}/${db}" -At -v ON_ERROR_STOP=1`, { input: sql, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
const dbExists = (db) => psql("postgres", `select count(*) from pg_database where datname='${db}'`) === "1";
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: opts.cwd || ROOT, env: { ...process.env, ...(opts.env || {}) }, encoding: "utf8", maxBuffer: 1 << 28, timeout: opts.timeout || 1800000 });
const tail = (r, n = 25) => ((r.stdout || "") + (r.stderr || "")).split("\n").slice(-n).join("\n");

/** a suite = a node script from tests/e2e; its output is parsed for PASS/FAIL lines */
function suite(file, env, label) {
  const r = run("node", [path.join(ROOT, "tests", file)], { cwd: SCRATCH, env, timeout: 2400000 });
  const out = (r.stdout || "") + (r.stderr || "");
  const pass = (out.match(/^PASS /gm) || []).length, fail = (out.match(/^FAIL /gm) || []).length;
  const fails = (out.match(/^FAIL .*$/gm) || []).map((l) => "    " + l.slice(0, 200));
  const crashed = r.status !== 0 && fail === 0;          // the script died / exited non-zero without printing a FAIL line
  const empty = pass + fail === 0;                        // exit code 0 but not a single check ran (script missing, wrong path, silent early exit)
  const inconsistent = r.status === 0 && fail > 0;        // printed FAIL lines yet exited 0
  const bad = fail > 0 || crashed || empty || inconsistent;
  note(label, bad ? "FAIL" : "PASS", `${pass} pass / ${pass + fail}${crashed ? " — script crashed: " + tail(r, 6).replace(/\n/g, " | ").slice(0, 300) : ""}${empty ? " — NO CHECKS RAN" : ""}${inconsistent ? " — FAIL lines but exit code 0" : ""}`);
  if (fails.length) console.log(fails.join("\n"));
  return { pass, fail: fail + (crashed || empty || inconsistent ? 1 : 0) };
}

const servers = [];
async function start(db, port) {
  const child = spawn("npx", ["next", "start", "-p", String(port)], { cwd: ROOT, detached: true, stdio: "ignore", env: { ...process.env, DATABASE_URL: `${PG}/${db}`, ERP_SECRET: "local_test_secret_local_test_secret", CATALOGUE_MEDIA_URL: `http://127.0.0.1:${MEDIA_PORT}` } });
  servers.push(child);
  for (let i = 0; i < 60; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const ok = await new Promise((res) => http.get({ host: "127.0.0.1", port, path: "/login" }, (rs) => { rs.resume(); res(rs.statusCode === 200); }).on("error", () => res(false)));
    if (ok) return child;
  }
  throw new Error(`the app did not start on :${port}`);
}
function stop(child) { try { process.kill(-child.pid, "SIGKILL"); } catch {} const i = servers.indexOf(child); if (i >= 0) servers.splice(i, 1); }
const freshCopy = (tmpl, db) => { psql("postgres", `drop database if exists "${db}"`); psql("postgres", `create database "${db}" template "${tmpl}"`); const r = run("npx", ["tsx", "scripts/migrate.ts"], { env: { DATABASE_URL: `${PG}/${db}` } }); if (r.status !== 0) throw new Error("migrating the copy failed: " + tail(r, 8)); };
const drop = (db) => { if (!keep) { try { psql("postgres", `drop database if exists "${db}"`); } catch {} } };
const e2eEnv = (db, extra = {}) => ({ TEST_DATABASE_URL: `${PG}/${db}`, TEST_BASE_URL: `http://localhost:${PORT}`, ...extra });
let mediaServer = null;

const git = (args) => spawnSync("git", args, { cwd: ROOT, encoding: "utf8" }).stdout.trim();
const pgStart = () => { try { return psql("postgres", "select pg_postmaster_start_time()::text"); } catch { return ""; } };
const SELFTEST = process.argv.includes("--selftest");

/** the runner proves it cannot hide a failure: fake suites that fail in every way a real one could are fed through the real suite() code path */
function selftest() {
  const dir = fs.mkdtempSync(path.join(SCRATCH, "fake-"));
  const w = (n, body) => { const f = path.join(dir, n); fs.writeFileSync(f, body); return f; };
  const cases = [
    ["a suite that prints a FAIL line and exits 1", w("a.js", 'console.log("PASS x"); console.log("FAIL y"); process.exit(1)'), "FAIL"],
    ["a suite that prints a FAIL line but exits 0", w("b.js", 'console.log("PASS x"); console.log("FAIL y"); process.exit(0)'), "FAIL"],
    ["a suite that crashes without any output", w("c.js", "throw new Error('boom')"), "FAIL"],
    ["a suite that exits 0 but runs no checks", w("d.js", 'console.log("hello")'), "FAIL"],
    ["a suite file that does not exist", path.join(dir, "missing.js"), "FAIL"],
    ["a suite that passes", w("e.js", 'console.log("PASS one"); console.log("PASS two")'), "PASS"],
  ];
  let bad = 0;
  for (const [label, file, want] of cases) {
    const before = results.length;
    suite(path.relative(path.join(ROOT, "tests"), file), {}, `selftest: ${label}`);
    const got = results[before].status; results.splice(before, 1);
    const ok = got === want; if (!ok) bad++;
    console.log(`   ${ok ? "ok " : "WRONG"} ${label} → ${got} (expected ${want})`);
  }
  note("runner self-test (the runner reports every kind of failing suite as FAIL and a good one as PASS)", bad ? "FAIL" : "PASS", `${cases.length - bad}/${cases.length} cases`);
}

(async () => {
  const t0 = Date.now();
  // ── code state: the results below belong to exactly this commit
  const head = git(["rev-parse", "--short", "HEAD"]), dirty = git(["status", "--porcelain", "--", "."]).split("\n").filter(Boolean);
  console.log(`code state: ${head}${dirty.length ? ` + ${dirty.length} uncommitted file(s)` : " (clean)"} · ${git(["log", "-1", "--format=%s"]).slice(0, 90)}`);
  if (dirty.length && !process.argv.includes("--allow-dirty")) note("code state is committed", "SKIP", `${dirty.length} uncommitted file(s): the results would not belong to a commit (use --allow-dirty to run anyway)`);
  // ── Postgres must be up, and must stay up (a restart in the middle makes the results unreliable)
  const pg0 = pgStart();
  if (!pg0) { note("Postgres reachable", "FAIL", `cannot connect to ${PG.replace(/:[^:@]*@/, ":***@")} — start it and run again`); console.log("\nRESULT: FAIL"); process.exit(1); }
  // ── every database the run depends on must exist (a lost / renamed database would otherwise surface as a confusing failure — or be skipped)
  const need = [["TEST_TEMPLATE_DB", TEMPLATE], ["TEST_OLD_DB", OLD], ["TEST_RELEASE_SRC", process.env.TEST_RELEASE_SRC || ""], ...UPGRADES.split(",").filter(Boolean).map((d) => ["TEST_UPGRADE_DBS", d.trim()])].filter(([, d]) => d);
  const missing = need.filter(([, d]) => !dbExists(d));
  if (missing.length) { note("required databases exist", "FAIL", `missing: ${missing.map(([k, d]) => `${d} (${k})`).join(", ")}`); console.log("\nRESULT: FAIL"); process.exit(1); }
  note("Postgres reachable and every required database exists", "PASS", `${need.length} databases, server up since ${pg0.slice(0, 19)}`);
  if (SELFTEST || want("selftest") || !only) selftest();
  if (SELFTEST) { const f = results.filter((r) => r.status === "FAIL"); console.log(f.length ? "RESULT: FAIL" : "RESULT: PASS"); process.exit(f.length ? 1 : 0); }
  if (want("typecheck")) { const r = run("npx", ["tsc", "--noEmit"]); note("typecheck (tsc --noEmit)", r.status === 0 ? "PASS" : "FAIL", r.status === 0 ? "" : tail(r, 8).replace(/\n/g, " | ").slice(0, 300)); }
  if (want("unit")) {
    const r = run("npx", ["tsx", "--test", ...fs.readdirSync(path.join(ROOT, "tests/unit")).filter((f) => f.endsWith(".test.ts")).map((f) => `tests/unit/${f}`)]);
    const o = (r.stdout || "") + (r.stderr || ""), p = (o.match(/^# pass (\d+)/m) || [])[1], f = (o.match(/^# fail (\d+)/m) || [])[1];
    note("unit tests", r.status === 0 && Number(p) > 0 && Number(f) === 0 ? "PASS" : "FAIL", `${p} pass / ${Number(p) + Number(f)}${Number(p) > 0 ? "" : " — NO TESTS RAN"}`);
  }
  if (want("migrations")) {
    const r = run("node", [path.join(ROOT, "tests/db/migrations.js")], { cwd: SCRATCH, env: { PGBASE: PG, TEST_UPGRADE_DBS: UPGRADES }, timeout: 3000000 });
    const o = (r.stdout || "") + (r.stderr || "");
    const crashed = r.status !== 0 && !/^FAIL /m.test(o);
    if (crashed) console.log("    the migration test script crashed: " + tail(r, 6));
    const cnt = (re) => (o.match(re) || []).length;
    const failM = cnt(/^FAIL M-/gm) + (crashed ? 1 : 0), failU = cnt(/^FAIL U-/gm);
    note("migrations: fresh database 0000 → newest, idempotency, schema drift", failM ? "FAIL" : "PASS", `${cnt(/^PASS M-/gm)} checks passed`);
    if (UPGRADES) note(`migrations: upgrades from ${UPGRADES.split(",").length} older databases`, failU || crashed ? "FAIL" : "PASS", `${cnt(/^PASS U-/gm)} checks passed`); else note("migrations: upgrades from older databases", "SKIP", "TEST_UPGRADE_DBS not set");
    const fail = failM + failU;
    if (fail) console.log((o.match(/^FAIL .*$/gm) || []).map((l) => "    " + l.slice(0, 220)).join("\n"));
  }
  if (want("rehearsal") || !only) {
    const SRC = process.env.TEST_RELEASE_SRC || "";
    if (!SRC) note("release rehearsal (backup → restore → upgrade → rollback on a production-like copy)", "SKIP", "TEST_RELEASE_SRC not set");
    else { const r = run("node", [path.join(ROOT, "tests/db/release-rehearsal.js")], { cwd: SCRATCH, env: { PGBASE: PG, SRC }, timeout: 1200000 }); const o = (r.stdout || "") + (r.stderr || ""); const p = (o.match(/^PASS /gm) || []).length, f = (o.match(/^FAIL /gm) || []).length + (r.status !== 0 && !/^FAIL /m.test(o) ? 1 : 0); note("release rehearsal (backup → restore → upgrade → rollback on a production-like copy)", f ? "FAIL" : "PASS", `${p} pass / ${p + f}`); if (f) console.log((o.match(/^FAIL .*$/gm) || []).map((l) => "    " + l.slice(0, 220)).join("\n")); }
  }
  if ((want("preflight") || want("rehearsal") || !only) && process.env.TEST_RELEASE_SRC) {
    // the release tooling itself: read-only pre-flight (expectations checked both ways) + a backup that is restored and compared with the live counts
    const SRC = process.env.TEST_RELEASE_SRC, URL = `${PG}/${SRC}`, counts = path.join(SCRATCH, "counts.json"), dump = path.join(SCRATCH, "src.dump");
    const applied = psql(SRC, "select count(*) from drizzle.__drizzle_migrations"), when = psql(SRC, "select max(created_at) from drizzle.__drizzle_migrations");
    const ok1 = run("npx", ["tsx", "scripts/preflight.ts", "--expect-applied", applied, "--expect-last-when", when, "--counts", counts], { env: { DATABASE_URL_DIRECT: URL } });
    const bad = run("npx", ["tsx", "scripts/preflight.ts", "--expect-applied", String(Number(applied) + 1)], { env: { DATABASE_URL_DIRECT: URL } });
    const leak = ((ok1.stdout || "") + (ok1.stderr || "")).includes(URL) || ((ok1.stdout || "") + (ok1.stderr || "")).includes("pw@");
    execSync(`pg_dump -Fc "${URL}" -f "${dump}"`);
    const vb = run("node", [path.join(ROOT, "tests/db/backup-verify.js"), "--dump", dump, "--counts", counts], { env: { PGBASE: PG } });
    note("release tooling: read-only pre-flight (passes on the right state, FAILS on a wrong one, never prints the URL) + backup restore verification", ok1.status === 0 && bad.status === 1 && !leak && vb.status === 0 ? "PASS" : "FAIL", `preflight ${ok1.status}/${bad.status}, url printed: ${leak}, backup-verify ${vb.status}`);
  }
  const needE2E = ["e2e", "p3", "p1", "p2", "stage"].some(want) || !only;
  if (needE2E) {
    if (!TEMPLATE) { for (const s of ["e2e: P3 stages 1-5 + permission matrix", "e2e: P3 workflow regression", "e2e: P1 regression", "e2e: P2 regression"]) note(s, "SKIP", "TEST_TEMPLATE_DB not set"); }
    else {
      const b = run("npx", ["next", "build"], { env: { ERP_SKIP_MIGRATIONS: "1", DATABASE_URL: `${PG}/${TEMPLATE}` }, timeout: 1500000 });
      note("production build (next build)", b.status === 0 ? "PASS" : "FAIL", b.status === 0 ? "" : tail(b, 10).replace(/\n/g, " | ").slice(0, 300));
      if (b.status === 0) {
        if (MEDIA && fs.existsSync(MEDIA)) { mediaServer = spawn("python3", ["-m", "http.server", String(MEDIA_PORT), "--bind", "127.0.0.1"], { cwd: MEDIA, detached: true, stdio: "ignore" }); await new Promise((r) => setTimeout(r, 1500)); }
        const D1 = `t_e2e_p3_${process.pid}`, D2 = `t_e2e_wf_${process.pid}`, D3 = `t_e2e_p12_${process.pid}`;
        try {
          if (want("p3") || want("e2e") || want("stage") || !only) {
            freshCopy(TEMPLATE, D1);
            let s = await start(D1, PORT), sOld = null;
            const extra = {};
            if (OLD && dbExists(OLD)) { const O = `t_e2e_old_${process.pid}`; psql("postgres", `drop database if exists "${O}"`); psql("postgres", `create database "${O}" template "${OLD}"`); sOld = await start(O, OLD_PORT); extra.TEST_BASE_URL_OLD = `http://localhost:${OLD_PORT}`; }
            else note("e2e: new code on an OLDER database (stage 1 safety check)", "SKIP", "TEST_OLD_DB not set");
            for (const [f, l] of [["e2e/stage1-supplier-identity.js", "e2e P3 stage 1 — supplier identity"], ["e2e/stage2-groups-moq.js", "e2e P3 stage 2 — groups + MOQ"], ["e2e/stage3-moq-total.js", "e2e P3 stage 3 — MOQ on total, No-MOQ, owner-only"], ["e2e/stage4-approvals-supply-receipts.js", "e2e P3 stage 4 — approvals, supply changes, receiving, PO print, rate security, concurrency"], ["e2e/po-pdf.js", "e2e P3 — the REAL purchase-order PDF (Chromium print → pdftotext): no customer / school / free text / selling rate"], ["e2e/stage5-moq-at-risk.js", "e2e P3 stage 5 — MOQ at risk after a supplier cut"], ["e2e/stage5-permissions.js", "e2e P3 stage 5 — permission matrix"], ["e2e/stage7-text-redaction.js", "e2e P3 release decision 1 — free text (notes, reasons, evidence) never reaches users without the prices permission"], ["e2e/stage6-release-review-probes.js", "e2e P3 release review — MOQ rule raised / deleted after a PO, approved exception kept"]]) suite(f, e2eEnv(D1, extra), l);
            stop(s); if (sOld) stop(sOld);
            drop(D1);
          }
          if (want("workflow") || want("e2e") || want("p3") || !only) {
            freshCopy(TEMPLATE, D2);
            psql(D2, "delete from procurement_po_lines; delete from procurement_receipts; delete from procurement_responses; delete from moq_exceptions; delete from procurement_pos; delete from procurement_requests");
            const s = await start(D2, PORT);
            suite("e2e/p3-workflow-regression.js", e2eEnv(D2), "e2e P3 workflow regression (ask → answer → OK → PO → receive / cancel)");
            stop(s); drop(D2);
          }
          if (want("p1") || want("p2") || want("e2e") || !only) {
            freshCopy(TEMPLATE, D3);
            const s = await start(D3, PORT);
            suite("e2e/p1-regression.js", e2eEnv(D3), "e2e P1 regression");
            if (MEDIA && fs.existsSync(MEDIA)) { psql(D3, "update catalogue_items set review_status='pending' where review_status<>'pending'"); suite("e2e/p2-regression.js", e2eEnv(D3), "e2e P2 regression"); }
            else note("e2e P2 regression", "SKIP", "TEST_MEDIA_DIR not set (the swatch pictures are not in the repository)");
            stop(s); drop(D3);
          }
        } catch (e) { note("e2e infrastructure", "FAIL", String(e.message || e).slice(0, 300)); }
      }
    }
  }
  for (const s of [...servers]) stop(s);
  if (mediaServer) { try { process.kill(-mediaServer.pid, "SIGKILL"); } catch {} }
  const pg1 = pgStart();
  if (pg1 !== pg0) note("Postgres stayed up during the whole run", "FAIL", pg1 ? `the server was RESTARTED during the run (${pg0.slice(0, 19)} → ${pg1.slice(0, 19)}) — the results are not reliable, run again` : "the server is not reachable any more");
  else note("Postgres stayed up during the whole run", "PASS", `no restart since ${pg0.slice(0, 19)}`);
  const f = results.filter((r) => r.status === "FAIL"), sk = results.filter((r) => r.status === "SKIP");
  console.log("\n──────────────── SUMMARY ────────────────");
  for (const r of results) console.log(`${r.status.padEnd(5)} ${r.step}${r.detail ? `  (${r.detail})` : ""}`);
  console.log(`code state: ${head}${dirty.length ? ` + ${dirty.length} uncommitted` : " (clean)"}`);
  console.log(`\n${results.length - f.length - sk.length} passed · ${f.length} FAILED · ${sk.length} SKIPPED · ${Math.round((Date.now() - t0) / 60000)} min`);
  fs.writeFileSync(path.join(process.cwd(), "test-summary.json"), JSON.stringify({ commit: head, dirtyFiles: dirty.length, postgresStart: pg0, results }, null, 1));
  if (f.length) { console.log("RESULT: FAIL"); process.exit(1); }
  if (sk.length) { console.log("RESULT: INCOMPLETE — nothing failed, but steps were skipped (see SKIP lines)"); process.exit(2); }
  console.log("RESULT: PASS"); process.exit(0);
})().catch((e) => { console.error(e); for (const s of servers) stop(s); process.exit(1); });

/**
 * Proves a database BACKUP is usable: restores a pg_dump (custom format) into a throw-away LOCAL database and compares the row count of every table
 * with the counts taken from the live database just before the dump (scripts/preflight.ts --counts counts.json).
 * usage: node tests/db/backup-verify.js --dump suxus-prod-before.dump --counts counts.json        (PGBASE = local Postgres, default postgres://postgres:pw@127.0.0.1:5432)
 * Exit 0 = the dump restores and every table has exactly the counted rows; 1 = mismatch / restore failed.  The dump is only READ; nothing is sent anywhere.
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const PG = process.env.PGBASE || "postgres://postgres:pw@127.0.0.1:5432";
if (!/@(127\.0\.0\.1|localhost)[:/]/.test(PG + "/")) { console.error("REFUSED: the verification restores into a LOCAL Postgres only"); process.exit(2); }
const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const dump = arg("dump"), counts = arg("counts");
if (!dump || !counts || !fs.existsSync(dump) || !fs.existsSync(counts)) { console.error("usage: node tests/db/backup-verify.js --dump <file.dump> --counts <counts.json>"); process.exit(2); }
const want = JSON.parse(fs.readFileSync(counts, "utf8"));
const D = `t_backup_verify_${process.pid}`;
const psql = (db, sql) => execSync(`psql "${PG}/${db}" -At -v ON_ERROR_STOP=1`, { input: sql, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
let bad = [];
try {
  psql("postgres", `drop database if exists "${D}"`); psql("postgres", `create database "${D}"`);
  execSync(`pg_restore --no-owner --no-privileges -d "${PG}/${D}" "${dump}"`, { stdio: "pipe" });
  const tables = psql(D, "select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1").split("\n").filter(Boolean);
  for (const [t, n] of Object.entries(want.counts)) { if (!tables.includes(t)) { bad.push(`${t}: missing`); continue; } const got = Number(psql(D, `select count(*) from "${t}"`)); if (got !== n) bad.push(`${t}: dump ${got} ≠ live ${n}`); }
  const applied = Number(psql(D, "select count(*) from drizzle.__drizzle_migrations"));
  if (applied !== want.applied) bad.push(`migrations: dump ${applied} ≠ live ${want.applied}`);
  console.log(`${bad.length ? "FAIL" : "PASS"} backup ${dump}: restored ${tables.length} tables, ${applied} migrations; ${bad.length ? bad.join("; ") : "every table has exactly the rows counted on the live database"}`);
} catch (e) { bad.push(String((e.stderr || e.message || e)).slice(0, 200)); console.log(`FAIL backup could not be restored: ${bad.join("; ")}`); }
finally { try { psql("postgres", `drop database if exists "${D}"`); } catch {} }
process.exit(bad.length ? 1 : 0);

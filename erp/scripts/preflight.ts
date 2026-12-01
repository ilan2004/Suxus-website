/**
 * READ-ONLY pre-flight of a database before a release. It never writes: every statement runs inside `BEGIN READ ONLY` and the connection is
 * opened read-only, so even a bug here cannot change data. The connection string is read from the environment (DATABASE_URL_DIRECT, else DATABASE_URL)
 * and is NEVER printed — only a short fingerprint of host + database name, so you can confirm it is the database you meant.
 *
 *   DATABASE_URL_DIRECT=… npx tsx scripts/preflight.ts --expect-applied 37 --expect-last-when 1795950734878 [--counts counts.json] [--compare counts.json]
 *
 *   --expect-applied N        the number of applied migrations must be N
 *   --expect-last-when T      the newest applied migration's created_at must equal T (drizzle decides "pending" by this timestamp)
 *   --expect-no-tables a,b    these tables must NOT exist yet (e.g. catalogue_versions,procurement_requests for a pre-P2 database)
 *   --counts FILE             write the row count of every table to FILE (before the release)
 *   --compare FILE            compare today's row counts with FILE (after the release): tables that existed must have the same number of rows
 *   --print-fingerprint       print ONLY the database fingerprint and exit (no connection is made)
 *   --differs-from FP         the database fingerprint must NOT equal FP (use it to prove staging is not production, and the other way round)
 * Exit code 0 = every expectation met, 1 = a mismatch (do NOT release), 2 = could not connect / bad usage.
 */
import fs from "node:fs";
import crypto from "node:crypto";
import postgres from "postgres";

const arg = (n: string) => { const i = process.argv.indexOf(`--${n}`); return i >= 0 ? process.argv[i + 1] : undefined; };
const url = process.env.DATABASE_URL_DIRECT || process.env.DATABASE_URL;
if (!url) { console.error("preflight: set DATABASE_URL_DIRECT (or DATABASE_URL) in the environment — it is never printed."); process.exit(2); }
const u = (() => { try { return new URL(url); } catch { return null; } })();
if (!u) { console.error("preflight: the connection string is not a valid URL."); process.exit(2); }
// The fingerprint covers host + port + USER + database name. The user matters: Supabase's poolers share one host per region and every project uses the
// database name "postgres" — only the user ("postgres.<project ref>") tells two projects apart. Nothing secret is printed, only a short hash.
const fingerprint = crypto.createHash("sha256").update(`${u.hostname}:${u.port || "5432"}|${decodeURIComponent(u.username)}|${u.pathname}`).digest("hex").slice(0, 10);
const pooled = /pooler/.test(u.hostname), hasRef = /^postgres\.[a-z0-9]+$/.test(decodeURIComponent(u.username));
if (process.argv.includes("--print-fingerprint")) { console.log(`database fingerprint: ${fingerprint}`); process.exit(0); }

(async () => {
  const sql = postgres(url, { max: 1, prepare: false, connection: { default_transaction_read_only: true } });
  const R: [string, boolean, string][] = [];
  const ok = (name: string, pass: boolean, info = "") => { R.push([name, pass, info]); console.log(`${pass ? "PASS" : "FAIL"} ${name}${info ? ` — ${info}` : ""}`); };
  try {
    await sql`begin read only`;
    const mode = (await sql`show transaction_read_only`)[0].transaction_read_only;
    console.log(`database fingerprint (host:port|user|database, sha256 prefix): ${fingerprint} · read-only: ${mode}`);
    ok("the session is READ ONLY (nothing can be written)", mode === "on");
    if (pooled && !hasRef) console.log("WARNING: a pooler host without a project-ref user (postgres.<ref>) — two projects could look alike; compare the project ref by hand as well");
    if (arg("differs-from")) ok(`this database is a DIFFERENT database from fingerprint ${arg("differs-from")}`, arg("differs-from") !== fingerprint, `this: ${fingerprint}`);
    const [m] = await sql`select count(*)::int as applied, coalesce(max(created_at), 0)::bigint as last_when from drizzle.__drizzle_migrations`;
    console.log(`migrations applied: ${m.applied} · newest created_at: ${m.last_when}`);
    if (arg("expect-applied")) ok(`applied migrations = ${arg("expect-applied")}`, String(m.applied) === arg("expect-applied"), `found ${m.applied}`);
    if (arg("expect-last-when")) ok(`newest migration timestamp = ${arg("expect-last-when")}`, String(m.last_when) === arg("expect-last-when"), `found ${m.last_when}`);
    const tables = (await sql`select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1`).map((r) => r.table_name as string);
    if (arg("expect-no-tables")) { const bad = arg("expect-no-tables")!.split(",").filter((t) => tables.includes(t)); ok(`tables that must not exist yet: ${arg("expect-no-tables")}`, bad.length === 0, bad.length ? `already exist: ${bad.join(", ")}` : ""); }
    const counts: Record<string, number> = {};
    for (const t of tables) counts[t] = Number((await sql.unsafe(`select count(*) as n from "${t}"`))[0].n);
    console.log(`tables: ${tables.length} · rows in orders/customers/web_orders/measurements/sales: ${["orders", "customers", "web_orders", "measurements", "sales"].map((t) => `${t}=${counts[t] ?? "-"}`).join(" ")}`);
    if (arg("counts")) { fs.writeFileSync(arg("counts")!, JSON.stringify({ fingerprint, applied: m.applied, last_when: String(m.last_when), counts }, null, 1)); console.log(`row counts written to ${arg("counts")}`); }
    if (arg("compare")) {
      const before = JSON.parse(fs.readFileSync(arg("compare")!, "utf8")) as { fingerprint: string; counts: Record<string, number> };
      ok("same database as the 'before' counts (fingerprint)", before.fingerprint === fingerprint, `${before.fingerprint} vs ${fingerprint}`);
      const diff = Object.keys(before.counts).filter((t) => counts[t] !== before.counts[t]).map((t) => `${t} ${before.counts[t]}→${counts[t] ?? "gone"}`);
      ok("every table that existed before still has the same number of rows", diff.length === 0, diff.join(", "));
    }
    await sql`rollback`;
  } catch (e) {
    console.error(`preflight: could not complete — ${(e as Error).message}`);
    process.exit(2);
  } finally { await sql.end({ timeout: 5 }); }
  process.exit(R.every(([, p]) => p) ? 0 : 1);
})();

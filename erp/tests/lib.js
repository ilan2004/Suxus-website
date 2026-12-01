/**
 * Shared helpers for the repository tests (tests/e2e/*.js). The e2e tests drive a RUNNING production build in a real browser
 * and check the database with psql. They write test data, so they REFUSE to run against anything but a local database:
 *   TEST_DATABASE_URL  postgres://…@127.0.0.1:5432/<test copy>     (host must be localhost / 127.0.0.1)
 *   TEST_BASE_URL      http://localhost:3500                       (host must be localhost)
 *   TEST_USER / TEST_PIN   a staff login of the test copy (owner)
 * Never point these at production.
 */
const { execSync } = require("node:child_process");

const DB = process.env.TEST_DATABASE_URL || "postgres://postgres:pw@127.0.0.1:5432/p3_test";
const E = process.env.TEST_BASE_URL || "http://localhost:3500";
const USER = process.env.TEST_USER || "Sahim KT";
const PIN = process.env.TEST_PIN || "246810";
for (const [name, v] of [["TEST_DATABASE_URL", DB], ["TEST_BASE_URL", E]]) {
  const host = new URL(v).hostname;
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
    console.error(`REFUSED: ${name} points at "${host}". The tests write data and run only against a local test database.`);
    process.exit(2);
  }
}

const q = (sql) => execSync(`psql "${DB}" -At -v ON_ERROR_STOP=1`, { input: sql, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();
const R = [];
const check = (name, cond, info = "") => {
  R.push([cond ? "PASS" : "FAIL", name, info]);
  console.log(cond ? "PASS" : "FAIL", name, info === "" ? "" : `— ${String(info).slice(0, 220)}`);
};
const summary = (file) => {
  const pass = R.filter((r) => r[0] === "PASS").length;
  console.log(`\n${pass} pass / ${R.length}`);
  if (file) require("node:fs").writeFileSync(file, JSON.stringify(R, null, 1));
  return R.length - pass;
};
async function login(page, base = E, user = USER, pin = PIN) {
  await page.goto(base + "/login");
  await page.waitForSelector(`button:has-text("${user}")`);
  await page.waitForTimeout(1200);
  await page.locator(`button:has-text("${user}")`).first().click();
  await page.keyboard.type(pin);
  await page.keyboard.press("Enter");
  await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60000 });
}
const toast = async (p) => (await p.locator("[data-sonner-toast]").allInnerTexts()).join(" / ");
module.exports = { DB, E, q, check, summary, login, toast, R };

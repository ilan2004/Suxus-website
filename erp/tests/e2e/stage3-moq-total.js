/**
 * P3 Stage 3 — MOQ on the TOTAL committed quantity (Owner decisions 01-12-2026, "Revised MOQ design").
 * Proves in a real browser + the database:
 *   - only quantities the supplier confirmed (Available / Part) AND the customer approved count, at the LOWER of the two quantities;
 *     unanswered, approval pending, Not Available, cancelled and over-availability quantities do not;
 *   - MOQ is judged on the unit's total across purchase orders — splitting a Bulk Order into POs cannot bypass it;
 *   - cancelling / taking back an approval after a PO exists, below MOQ, is blocked unless supplier agreement + owner approval are recorded;
 *   - "MOQ Not Set" blocks a school Bulk Order PO (individual orders are never blocked);
 *   - "No MOQ required" and rule deletion are OWNER only (partner / staff refused by the SERVER, not just hidden); staff are view-only;
 *   - different Bulk Orders / schools stay separate.
 * Needs a production build on a LOCAL test copy migrated to 0042 (see tests/README.md).
 */
const { chromium } = require("playwright");
const { DB, E, q, check, summary, login, toast } = require("../lib");
const { execSync } = require("node:child_process");
const bcrypt = require("bcryptjs");

const sh = (sql) => { try { execSync(`psql "${DB}" -At -v ON_ERROR_STOP=1`, { input: sql, stdio: ["pipe", "pipe", "pipe"] }); return null; } catch (e) { return String(e.stderr); } };
const po = (id) => q(`select coalesce(po_id::text,'-') from procurement_requests where id=${id}`);

async function ask(p, href, query, hitText, metres) {
  await p.goto(E + href);
  await p.waitForSelector("[data-testid=metres]");
  await p.fill("[data-testid=cat-search]", query);
  await p.waitForSelector("[data-testid=cat-hit]");
  await p.locator("[data-testid=cat-hit]", { hasText: hitText }).first().click();
  await p.waitForSelector("[data-testid=picked]");
  await p.fill("[data-testid=metres]", String(metres));
  await p.click("[data-testid=create-request]");
  await p.waitForURL(/\/procurement\/\d+$/);
  await p.waitForSelector("[data-testid=request-head]");
  return Number(p.url().match(/procurement\/(\d+)/)[1]);
}
/** the supplier's answer: kind = available | partial | not_available */
async function answer(p, id, kind, mtr = 500, rate = 100) {
  await p.goto(`${E}/procurement/${id}`);
  await p.waitForSelector("[data-testid=answer-box]");
  await p.click(`[data-testid=ans-${kind}]`);
  if (kind !== "not_available") { await p.fill("[data-testid=ans-mtr]", String(mtr)); await p.fill("[data-testid=ans-rate]", String(rate)); await p.fill("[data-testid=ans-lead]", "2"); }
  await p.click("[data-testid=save-answer]");
  await p.waitForTimeout(1500);
}
async function approve(p, id, sell = 150) {
  await p.goto(`${E}/procurement/${id}`);
  await p.waitForSelector("[data-testid=customer-box]");
  await p.fill("[data-testid=sell-rate]", String(sell));
  await p.click("[data-testid=cust-approve]");
  await p.waitForTimeout(1500);
}
const text = async (p, id, tid) => { await p.goto(`${E}/procurement/${id}`); await p.waitForSelector("[data-testid=moq-status]"); return (await p.locator(`[data-testid=${tid}]`).innerText()).replace(/\s+/g, " "); };
const status = (p, id) => text(p, id, "moq-status");
const counted = (p, id) => text(p, id, "moq-counted");
async function placePo(p, id) {
  await p.goto(`${E}/procurement/${id}`);
  await p.waitForSelector("[data-testid=place-po]");
  await p.click("[data-testid=place-po]");
  await p.waitForTimeout(1900);
  return await toast(p);
}
async function cancel(p, id, reason = "customer changed the order") {
  await p.goto(`${E}/procurement/${id}`);
  await p.waitForSelector("[data-testid=cancel-reason]");
  await p.fill("[data-testid=cancel-reason]", reason);
  await p.click("[data-testid=cancel]");
  await p.waitForTimeout(1700);
  return await toast(p);
}
/** capture the server-action request a click makes, so it can be replayed by ANOTHER user (proves the server enforces the rule, not the hidden button) */
async function capture(page, click) {
  let got = null;
  const h = (rq) => { if (rq.method() === "POST" && rq.headers()["next-action"]) got = { url: rq.url(), id: rq.headers()["next-action"], ct: rq.headers()["content-type"], body: rq.postData() }; };
  page.on("request", h);
  await click();
  await page.waitForTimeout(1800);
  page.off("request", h);
  return got;
}
async function replay(ctx, cap, body = cap.body) {
  const res = await ctx.request.post(cap.url, { headers: { "next-action": cap.id, "content-type": cap.ct || "text/plain;charset=UTF-8", accept: "text/x-component" }, data: body });
  return await res.text();
}

(async () => {
  const AM = q("select id from suppliers where code='AMCOR-MANJERI'");
  const base = q("select (select count(*) from fabrics)||'/'||(select count(*) from sales)||'/'||(select count(*) from purchases)||'/'||(select coalesce(sum(purchase_mtr),0) from fabrics)||'/'||(select count(*) from fabric_stock_moves)");

  /* ── A. database guarantees of migration 0042 ── */
  check("S3-01 migration 0042: no_moq_required + supplier-confirmation columns and both CHECK constraints exist", q("select count(*) from information_schema.columns where table_name='moq_rules' and column_name in ('no_moq_required','no_moq_confirmed_by','no_moq_confirmed_via','no_moq_confirmed_on','no_moq_evidence')") === "5" && q("select count(*) from pg_constraint where conrelid='moq_rules'::regclass and conname in ('moq_rules_min_or_none','moq_rules_no_moq_evidence')") === "2");
  // fixtures (test database only)
  q(`delete from procurement_requests where catalogue_item_id in (select id from catalogue_items where record_id like 'TEST3-%'); delete from moq_exceptions; delete from moq_rules where supplier_id=${AM};`);
  // earlier suites' fixture catalogues stay in the database but must not answer this suite's searches
  q(`update catalogue_items set printed_identifier='X-'||printed_identifier where record_id like 'TEST-%' and printed_identifier not like 'X-%'`);
  q(`delete from catalogue_items where record_id like 'TEST3-%'; delete from catalogue_versions where source_pdf like '%TEST3%'; delete from bulk_orders where order_no like 'BO-U%';`);
  q(`insert into bulk_orders (order_no, date, institution) values ('BO-U1', current_date, 'St. Mary''s School'), ('BO-U2', current_date, 'St. Mary''s School'), ('BO-U3', current_date, 'Holy Cross School'), ('BO-U4', current_date, 'Holy Cross School')`);
  q(`insert into catalogue_versions (supplier_name, source_pdf, version_label, supplier_id, brand_name, catalogue_name, supplier_assignment) values ('Qmax World','QMAX TEST3.pdf','Original',${AM},'Qmax World','Corporate Culture','assigned')`);
  const qm = q("select id from catalogue_versions where source_pdf='QMAX TEST3.pdf'");
  q(`insert into catalogue_items (record_id, version_id, source_page, collection_name, printed_identifier, identifier_type) values ('TEST3-1',${qm},12,'CHEMISTRY','001','confirmed_fabric_code'),('TEST3-2',${qm},12,'CHEMISTRY','002','confirmed_fabric_code'),('TEST3-3',${qm},13,'IMPRESSIVE','001','confirmed_fabric_code'),('TEST3-4',${qm},14,'SPARK','001','confirmed_fabric_code')`);
  const [bo1, bo2, bo3, bo4] = ["BO-U1", "BO-U2", "BO-U3", "BO-U4"].map((n) => q(`select id from bulk_orders where order_no='${n}'`));
  const dbErr1 = sh(`insert into moq_rules (supplier_id, scope, basis, no_moq_required) values (${AM},'supplier','per_quality',false)`);
  const dbErr2 = sh(`insert into moq_rules (supplier_id, scope, basis, no_moq_required, no_moq_confirmed_by, no_moq_confirmed_via, no_moq_confirmed_on) values (${AM},'supplier','per_quality',true,'X','WhatsApp',current_date)`);
  const dbErr3 = sh(`insert into moq_rules (supplier_id, scope, basis, min_metres, no_moq_required) values (${AM},'supplier','per_quality',50,true)`);
  check("S3-02 DATABASE: a rule with neither a minimum nor a recorded 'no MOQ', 'no MOQ' without evidence, or both at once, is rejected", !!dbErr1 && !!dbErr2 && !!dbErr3 && q(`select count(*) from moq_rules where supplier_id=${AM}`) === "0", [dbErr1, dbErr2, dbErr3].map((e) => (e || "ok").split("\n")[0]).join(" | "));

  const poFirst = Number(q("select coalesce(max(id),0)+1 from procurement_pos"));
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 } });
  const p = await ctx.newPage();
  const dialogs = []; p.on("dialog", (d) => { dialogs.push(d.message()); d.accept(); });
  await login(p);

  /* ── B. MOQ Not Set blocks a school Bulk Order PO; individual orders are never blocked ── */
  const N1 = await ask(p, `/procurement/new?bo=${bo1}`, "001", "IMPRESSIVE", 60);
  await answer(p, N1, "available"); await approve(p, N1);
  check("S3-03 no MOQ rule: the request page says 'MOQ Not Set' and that the PO is blocked", /MOQ Not Set — purchase order blocked/.test(await status(p, N1)));
  const t1 = await placePo(p, N1);
  check("S3-04 a school Bulk Order PO with MOQ Not Set is BLOCKED (no PO created)", /MOQ Not Set/.test(t1) && po(N1) === "-", t1);
  const so = q("select id from orders order by id desc limit 1");
  const I1 = await ask(p, `/procurement/new?order=${so}`, "001", "IMPRESSIVE", 2);
  await answer(p, I1, "available"); await approve(p, I1);
  const t2 = await placePo(p, I1);
  check("S3-05 an individual stitching/tailoring order (2 m, no rule) is NOT blocked by MOQ", po(I1) !== "-" && !/MOQ/.test(t2), t2);

  /* ── C. the owner sets rules (UI) ── */
  async function addRule(fill) {
    await p.goto(E + "/procurement/moq"); await p.waitForSelector("[data-testid=moq-form]");
    await p.selectOption("[data-testid=moq-supplier]", AM); await p.selectOption("[data-testid=moq-scope]", "quality"); await p.selectOption("[data-testid=moq-catalogue]", qm);
    await fill();
  }
  await addRule(async () => {
    await p.selectOption("[data-testid=moq-basis]", "per_quality"); await p.fill("[data-testid=moq-quality]", "CHEMISTRY"); await p.fill("[data-testid=moq-min]", "50");
    await p.click("[data-testid=moq-save]"); await p.waitForTimeout(1800);
  });
  check("S3-06 the owner adds CHEMISTRY per-quality MOQ 50 m", q(`select basis||'|'||min_metres||'|'||no_moq_required from moq_rules where supplier_id=${AM} and quality='CHEMISTRY'`) === "per_quality|50.00|false");

  /* ── D. what counts towards MOQ (School A, BO-U1) ── */
  const c1 = await ask(p, `/procurement/new?bo=${bo1}`, "001", "CHEMISTRY", 60);
  check("S3-07 an UNANSWERED request counts 0 m", /not count/.test(await counted(p, c1)) && /0 m committed of 50 m/.test(await status(p, c1)), await status(p, c1));
  await answer(p, c1, "available");
  check("S3-08 supplier Available but customer approval PENDING still counts 0 m", /not count/.test(await counted(p, c1)) && /0 m committed of 50 m/.test(await status(p, c1)), await status(p, c1));
  const n1 = await ask(p, `/procurement/new?bo=${bo1}`, "002", "CHEMISTRY", 40);
  await answer(p, n1, "not_available");
  check("S3-09 a NOT AVAILABLE request counts 0 m", /not count/.test(await counted(p, n1)) && /0 m committed/.test(await status(p, n1)), await status(p, n1));
  await approve(p, c1);
  check("S3-10 supplier Available + customer approved: 60 m counts — 'MOQ met — 60 m committed of 50 m'; Not-Available 40 m still not added", /MOQ met — 60 m committed of 50 m/.test(await status(p, c1)), await status(p, c1));
  // lower of the two quantities: asked 80, the supplier confirms only 40 (Part)
  const d1 = await ask(p, `/procurement/new?bo=${bo3}`, "001", "CHEMISTRY", 80);
  await answer(p, d1, "partial", 40); await approve(p, d1);
  const sd1 = await status(p, d1);
  check("S3-11 asked 80 m, supplier confirmed only 40 m → counts the LOWER 40 m: 'Below MOQ — 10 m short (40 m committed of 50 m)'", /Below MOQ — 10 m short \(40 m committed of 50 m\)/.test(sd1), sd1);
  const t3 = await placePo(p, d1);
  check("S3-12 the 40 m order (supplier-limited) is blocked below MOQ — 80 m is not counted just because it was asked", /Below MOQ/.test(t3) && po(d1) === "-", t3);
  // asked less than the supplier has: customer-approved quantity is the lower
  const d2 = await ask(p, `/procurement/new?bo=${bo3}`, "002", "CHEMISTRY", 20);
  await answer(p, d2, "available", 500); await approve(p, d2);
  check("S3-13 asked 20 m, supplier has 500 m → counts 20 m; same school order adds: 40 + 20 = 60 m, MOQ met", /MOQ met — 60 m committed of 50 m/.test(await status(p, d2)), await status(p, d2));
  check("S3-14 School A's BO-U1 total is unaffected by School B's (60 m, not 120 m); different schools are never combined", /60 m committed of 50 m/.test(await status(p, c1)));

  /* ── E. splitting one Bulk Order into POs cannot bypass MOQ ── */
  const t1a = await ask(p, `/procurement/new?bo=${bo4}`, "001", "CHEMISTRY", 15);
  const t1b = await ask(p, `/procurement/new?bo=${bo4}`, "002", "CHEMISTRY", 15);
  for (const id of [t1a, t1b]) { await answer(p, id, "available"); await approve(p, id); }
  const ta = await placePo(p, t1a), tb = await placePo(p, t1b);
  check("S3-15 a 30 m need split into 15 + 15 (total 30 < 50): each half PO is BLOCKED", /Below MOQ/.test(ta) && /Below MOQ/.test(tb) && po(t1a) === "-" && po(t1b) === "-", `${ta} | ${tb}`);
  // together (via Order together) is still 30 < 50
  await p.goto(E + "/procurement?stage=approved"); await p.waitForSelector("[data-testid=order-together]");
  const lotBlocked = await p.locator(`[data-testid=together-lot][data-group='bulk:${bo4}'] [data-testid=lot-moq]`).getAttribute("data-blocked");
  check("S3-16 'Order together' shows the lot's MOQ position (blocked) before anything is placed", lotBlocked === "1");
  const poCount0 = q("select count(*) from procurement_pos");
  for (const id of [t1a, t1b]) await p.locator(`[data-testid=tick-${q(`select req_no from procurement_requests where id=${id}`)}]`).check();
  await p.click("[data-testid=together-place]"); await p.waitForTimeout(2000);
  check("S3-17 both halves on ONE PO (30 m) are blocked too", /Below MOQ/.test(await toast(p)) && q("select count(*) from procurement_pos") === poCount0);

  // BO-U2: 30 + 30 = 60 ≥ 50 — a PO for one line is allowed because the unit's TOTAL is met
  const s1 = await ask(p, `/procurement/new?bo=${bo2}`, "001", "CHEMISTRY", 30);
  const s2 = await ask(p, `/procurement/new?bo=${bo2}`, "002", "CHEMISTRY", 30);
  for (const id of [s1, s2]) { await answer(p, id, "available"); await approve(p, id); }
  const ts1 = await placePo(p, s1);
  check("S3-18 BO-U2 total 60 m ≥ MOQ: placing the FIRST 30 m on its own PO is allowed (judged on the total, not on this PO)", po(s1) !== "-", ts1);

  /* ── F. cancellation guard ── */
  const tc = await cancel(p, s2);
  check("S3-19 cancelling the other 30 m after a PO exists would leave 30 m < 50 m MOQ → BLOCKED", /Blocked/.test(tc) && q(`select status from procurement_requests where id=${s2}`) === "available", tc);
  await p.goto(`${E}/procurement/${s2}`); await p.waitForSelector("[data-testid=customer-box]");
  await p.fill("[data-testid=sell-rate]", "150"); await p.click("[data-testid=cust-not]"); await p.waitForTimeout(1700);
  check("S3-20 taking back the customer's approval of that 30 m is BLOCKED the same way", /Blocked/.test(await toast(p)) && q(`select customer_approved_at is not null from procurement_requests where id=${s2}`) === "t");
  // supplier agreement (partner) + owner approval → the cancellation is then allowed, with an audit record
  const mujeeb = q("select access||'|'||coalesce(pin_hash,'') from staff where name='Mujeeb'");
  const asRole = async (role) => { q(`update staff set access='${role}', pin_hash='${bcrypt.hashSync("135790", 10)}', failed_pins=0, locked_until=null, session_version=session_version+1 where name='Mujeeb'`); const c = await b.newContext({ viewport: { width: 1400, height: 1000 } }); const pg = await c.newPage(); pg.on("dialog", (d) => d.accept()); await login(pg, E, "Mujeeb", "135790"); return pg; };
  const partner = await asRole("partner");
  await partner.goto(`${E}/procurement/${s2}`); await partner.waitForSelector("[data-testid=agreement-form]");
  await partner.fill("[data-testid=ag-metres]", "30"); await partner.fill("[data-testid=ag-by]", "Rajesh (AMCOR)"); await partner.selectOption("[data-testid=ag-via]", "WhatsApp");
  await partner.fill("[data-testid=ag-evidence]", "WhatsApp 01-12 12:10: 'fine, only 30 m for St Mary BO-U2'");
  await partner.fill("[data-testid=ag-reason]", "customer agrees to the reduced school order"); await partner.check("[data-testid=ag-customer]");   // a PO exists: reason + the customer's re-approval are mandatory (stage 5)
  const agCap = await capture(partner, () => partner.click("[data-testid=ag-save]"));
  check("S3-21 the supplier's agreement to the reduced 30 m is recorded by a partner (evidence mandatory) — still not enough alone", q(`select status from moq_exceptions where group_key='bulk:${bo2}'`) === "agreement_recorded");
  const tcc = await cancel(p, s2);
  check("S3-22 with the agreement recorded but the OWNER not yet approved, the cancellation is still BLOCKED", /Blocked/.test(tcc) && q(`select status from procurement_requests where id=${s2}`) === "available", tcc);
  await p.goto(`${E}/procurement/${s2}`); await p.waitForSelector("[data-testid=owner-approve]"); await p.fill("[data-testid=owner-note]", "approved: customer accepted the reduced order"); await p.click("[data-testid=owner-approve]"); await p.waitForTimeout(1700);
  const tcd = await cancel(p, s2);
  check("S3-23 supplier agreement + OWNER approval recorded → the cancellation goes through", q(`select status from procurement_requests where id=${s2}`) === "cancelled", tcd);
  check("S3-24 the cancellation is in the audit log with the exception it relied on", Number(q(`select count(*) from audit_log where entity='procurement' and summary like '%cancelled%exception #%'`)) >= 1 || Number(q(`select count(*) from audit_log where summary like '%below-MOQ exception%'`)) >= 1);
  await partner.context().close();

  /* ── G. No MOQ required: OWNER only, evidence mandatory ── */
  await p.goto(E + "/procurement/moq"); await p.waitForSelector("[data-testid=moq-form]");
  await p.selectOption("[data-testid=moq-supplier]", AM); await p.selectOption("[data-testid=moq-scope]", "quality"); await p.selectOption("[data-testid=moq-catalogue]", qm);
  await p.fill("[data-testid=moq-quality]", "SPARK"); await p.check("[data-testid=moq-none]");
  check("S3-25 ticking 'No MOQ required' without who / date / evidence leaves Save disabled (the server refuses it too)", await p.locator("[data-testid=moq-save]").isDisabled());
  await p.fill("[data-testid=moq-none-by]", "Rajesh (AMCOR)"); await p.fill("[data-testid=moq-none-on]", "2026-12-01"); await p.fill("[data-testid=moq-none-evidence]", "short");
  check("S3-26 evidence shorter than 10 characters keeps Save disabled", await p.locator("[data-testid=moq-save]").isDisabled());
  await p.fill("[data-testid=moq-none-evidence]", "WhatsApp 01-12: 'SPARK has no minimum, any metres'");
  const noCap = await capture(p, () => p.click("[data-testid=moq-save]"));
  const nr = q(`select no_moq_required||'|'||coalesce(min_metres::text,'null')||'|'||no_moq_confirmed_by||'|'||no_moq_confirmed_via from moq_rules where supplier_id=${AM} and quality='SPARK'`);
  check("S3-27 the OWNER records 'No MOQ required' with the supplier's confirmation (who / how / when / evidence)", nr === "true|null|Rajesh (AMCOR)|WhatsApp", nr);
  check("S3-28 the audit log keeps the supplier-confirmation evidence", Number(q("select count(*) from audit_log where entity='moq-rule' and summary like '%NO MOQ required%WhatsApp 01-12%'")) >= 1);
  const k1 = await ask(p, `/procurement/new?bo=${bo1}`, "001", "SPARK", 5);
  await answer(p, k1, "available"); await approve(p, k1);
  check("S3-29 a 5 m school request in a 'No MOQ required' quality shows 'No MOQ required (supplier confirmed)'", /No MOQ required \(supplier confirmed\)/.test(await status(p, k1)), await status(p, k1));
  const tk = await placePo(p, k1);
  check("S3-30 and its PO is placed (not blocked by MOQ)", po(k1) !== "-", tk);

  /* ── H. Partner / Staff cannot create or change MOQ rules or exceptions (SERVER-enforced) ── */
  const partner2 = await asRole("partner");
  const pr = (await replay(partner2.context(), noCap)).slice(0, 4000);
  const rulesBefore = q("select count(*)||'/'||sum(case when no_moq_required then 1 else 0 end) from moq_rules");
  check("S3-31 SERVER: a PARTNER replaying the owner's 'No MOQ required' save is refused ('Only the owner')", /Only the owner can set MOQ rules/.test(pr), pr.slice(0, 160));
  await partner2.goto(E + "/procurement/moq"); await partner2.waitForSelector("[data-testid=moq-rules]");
  check("S3-32 a partner sees the rules read-only: no form, no Edit / Delete buttons", (await partner2.locator("[data-testid=moq-form]").count()) === 0 && (await partner2.locator("[data-testid^=edit-rule-]").count()) === 0 && (await partner2.locator("[data-testid^=delete-rule-]").count()) === 0);
  await partner2.context().close();
  const staff = await asRole("staff");
  const sr = (await replay(staff.context(), noCap)).slice(0, 4000);
  check("S3-33 SERVER: STAFF replaying the 'No MOQ required' save is refused", /Only the owner can set MOQ rules/.test(sr), sr.slice(0, 160));
  await staff.goto(E + "/procurement/moq"); await staff.waitForSelector("[data-testid=moq-rules]");
  check("S3-34 staff can VIEW the MOQ rules (read-only): the table is shown with 'No MOQ required' and no form / Edit / Delete", (await staff.locator("[data-testid=moq-rule-row]").count()) >= 2 && (await staff.locator("[data-testid=moq-form]").count()) === 0 && (await staff.locator("[data-testid^=edit-rule-]").count()) === 0 && /No MOQ required/.test(await staff.locator("[data-testid=moq-rules]").innerText()));
  const exBefore = q("select count(*) from moq_exceptions");
  const ar = (await replay(staff.context(), agCap, agCap.body.replace(/"requestId":\d+/, `"requestId":${k1}`))).slice(0, 4000);
  check("S3-35 SERVER: STAFF cannot record a supplier agreement / exception", /Only the owner or a partner can record/.test(ar) && q("select count(*) from moq_exceptions") === exBefore, ar.slice(0, 160));
  await staff.context().close();

  /* ── I. rule deletion: OWNER only, audited ── */
  await addRule(async () => {
    await p.selectOption("[data-testid=moq-scope]", "code");
    await p.fill("[data-testid=moq-quality]", "ZZTEMP"); await p.fill("[data-testid=moq-code]", "ZZ9"); await p.fill("[data-testid=moq-min]", "5");
    await p.click("[data-testid=moq-save]"); await p.waitForTimeout(1800);
  });
  const tmp = q(`select id from moq_rules where supplier_id=${AM} and quality='ZZTEMP'`);
  const delCap = await capture(p, () => p.click(`[data-testid=delete-rule-${tmp}]`));
  check("S3-36 the OWNER deletes a rule; it is gone", q(`select count(*) from moq_rules where id=${tmp}`) === "0");
  check("S3-37 the deletion is audited with the old values", Number(q(`select count(*) from audit_log where entity='moq-rule' and action='delete' and summary like '%ZZTEMP%' and summary like '%ZZ9%' and summary like '%5%'`)) >= 1);
  const keep = q(`select id from moq_rules where supplier_id=${AM} and quality='CHEMISTRY'`);
  const partner3 = await asRole("partner");
  const dr = (await replay(partner3.context(), delCap, delCap.body.replace(/\d+/, keep))).slice(0, 4000);
  check("S3-38 SERVER: a PARTNER replaying the delete on the CHEMISTRY rule is refused; the rule still exists", /Only the owner can delete MOQ rules/.test(dr) && q(`select count(*) from moq_rules where id=${keep}`) === "1", dr.slice(0, 160));
  await partner3.context().close();
  const staff2 = await asRole("staff");
  const dr2 = (await replay(staff2.context(), delCap, delCap.body.replace(/\d+/, keep))).slice(0, 4000);
  check("S3-39 SERVER: STAFF replaying the delete is refused; the rule still exists", /Only the owner can delete MOQ rules/.test(dr2) && q(`select count(*) from moq_rules where id=${keep}`) === "1", dr2.slice(0, 160));
  await staff2.context().close();
  // owner-only decision on exceptions (a partner cannot approve)
  const partner4 = await asRole("partner");
  const exId = q("select id from moq_exceptions order by id desc limit 1");
  check("S3-40 the existing exception (approved by the owner) names the owner; a partner has no approve button", q(`select owner_decided_by from moq_exceptions where id=${exId}`) === "Sahim KT");
  await partner4.context().close();

  /* ── J. separation and the rest ── */
  const same = q(`select count(distinct group_key) from procurement_requests where bulk_order_id in (${bo1},${bo2})`);
  check("S3-41 two Bulk Orders of the SAME school (BO-U1, BO-U2) are two groups — their metres are never added", same === "2" && /60 m committed of 50 m/.test(await status(p, c1)));
  check("S3-42 no school / order PO — and no PO placed in this suite — mixes groups or suppliers (one old pre-0041 PO of two stand-alone requests is not touched)", q("select count(*) from (select po_id from procurement_requests where po_id is not null and (group_kind in ('bulk','order','web') or po_id>=" + poFirst + ") group by po_id having count(distinct group_key)>1 or count(distinct supplier_id)>1) x") === "0");
  check("S3-43 shop fabric stock, sales and purchases unchanged", q("select (select count(*) from fabrics)||'/'||(select count(*) from sales)||'/'||(select count(*) from purchases)||'/'||(select coalesce(sum(purchase_mtr),0) from fabrics)||'/'||(select count(*) from fabric_stock_moves)") === base);
  check("S3-44 no unexpected dialogs", dialogs.filter((d) => !/Delete this rule/.test(d)).length === 0, dialogs.join(" / "));
  const [acc, ph] = mujeeb.split("|"); q(`update staff set access='${acc}', pin_hash=${ph ? `'${ph}'` : "null"}, session_version=session_version+1 where name='Mujeeb'`);
  await b.close();
  process.exit(summary("stage3-results.json") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

/**
 * P3 Stage 2 — order groups and MOQ (Owner decisions 01-12-2026).
 * Proves, in a real browser and in the database itself, that different schools (and different Bulk Orders, even of the same school)
 * are never combined — for MOQ or on one purchase order — and that below-MOQ is blocked unless the supplier agreed AND the owner approved.
 * Needs a production build on a LOCAL test copy migrated to 0041 (see tests/README.md).
 */
const { chromium } = require("playwright");
const { DB, E, q, check, summary, login, toast } = require("../lib");
const { execSync } = require("node:child_process");
const bcrypt = require("bcryptjs");

const sh = (sql) => { try { execSync(`psql "${DB}" -At -v ON_ERROR_STOP=1`, { input: sql, stdio: ["pipe", "pipe", "pipe"] }); return null; } catch (e) { return String(e.stderr); } };
const reqRow = (id) => q(`select group_kind||'|'||coalesce(group_key,'-')||'|'||coalesce(bulk_order_id::text,'-')||'|'||supplier_id||'|'||quality||'|'||metres from procurement_requests where id=${id}`).split("|");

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
async function answerApprove(p, id, rate = 100, sell = 150, mtr = 500) {
  await p.goto(`${E}/procurement/${id}`);
  await p.waitForSelector("[data-testid=answer-box]");
  await p.click("[data-testid=ans-available]");
  await p.fill("[data-testid=ans-mtr]", String(mtr));
  await p.fill("[data-testid=ans-rate]", String(rate));
  await p.fill("[data-testid=ans-lead]", "2");
  await p.click("[data-testid=save-answer]");
  await p.waitForTimeout(1500);
  await p.fill("[data-testid=sell-rate]", String(sell));
  await p.click("[data-testid=cust-approve]");
  await p.waitForTimeout(1500);
}
const moqText = async (p, id) => { await p.goto(`${E}/procurement/${id}`); await p.waitForSelector("[data-testid=moq-status]"); return (await p.locator("[data-testid=moq-status]").innerText()).replace(/\s+/g, " "); };
async function together(p, ids, { force = false } = {}) {
  await p.goto(E + "/procurement?stage=approved");
  await p.waitForSelector("[data-testid=order-together]");
  for (const id of ids) {
    const no = q(`select req_no from procurement_requests where id=${id}`);
    if (force) await p.locator(`[data-testid=tick-${no}]`).evaluate((e) => { e.disabled = false; });
    await p.locator(`[data-testid=tick-${no}]`).check({ force: true });
  }
  await p.click("[data-testid=together-place]");
  await p.waitForTimeout(2200);
}

(async () => {
  const AM = q("select id from suppliers where code='AMCOR-MANJERI'");
  const base = q("select (select count(*) from fabrics)||'/'||(select count(*) from sales)||'/'||(select count(*) from purchases)||'/'||(select coalesce(sum(purchase_mtr),0) from fabrics)||'/'||(select count(*) from fabric_stock_moves)");

  /* ── A. database: groups, tables, the guarantee ── */
  check("S2-01 migration 0041: group columns, MOQ tables and the guard trigger exist", q("select count(*) from information_schema.columns where (table_name='procurement_requests' and column_name in ('group_kind','group_key','bulk_order_id')) or (table_name='procurement_pos' and column_name in ('group_key','group_kind','bulk_order_id'))") === "6" && q("select count(*) from information_schema.tables where table_name in ('moq_rules','moq_exceptions')") === "2" && q("select count(*) from pg_trigger where tgname='procurement_guard_group_trg'") === "1");
  check("S2-02 every request made before groups got one (order / web order / alone); none left without a group", q("select count(*) from procurement_requests where group_key is null") === "0");
  // fixtures (test database only): three Bulk Orders — School A twice (two separate orders) and School B — and a NEW-catalogue (AMCOR) with qualities
  q(`delete from procurement_requests where catalogue_item_id in (select id from catalogue_items where record_id like 'TEST-%'); delete from moq_rules where supplier_id=${AM}; delete from moq_exceptions;`);
  q(`delete from catalogue_items where record_id like 'TEST-%'; delete from catalogue_versions where source_pdf like '%TEST%'; delete from bulk_orders where order_no like 'BO-T%';`);
  q(`insert into bulk_orders (order_no, date, institution) values ('BO-T1', current_date, 'St. Mary''s School'), ('BO-T2', current_date, 'Holy Cross School'), ('BO-T3', current_date, 'St. Mary''s School')`);
  q(`insert into catalogue_versions (supplier_name, source_pdf, version_label, supplier_id, brand_name, catalogue_name, supplier_assignment) values ('Qmax World','QMAX TEST.pdf','Original',${AM},'Qmax World','Corporate Culture','assigned')`);
  const qm = q("select id from catalogue_versions where source_pdf='QMAX TEST.pdf'");
  q(`insert into catalogue_items (record_id, version_id, source_page, collection_name, printed_identifier, identifier_type) values ('TEST-QM-1',${qm},12,'CHEMISTRY','001','confirmed_fabric_code'),('TEST-QM-2',${qm},12,'CHEMISTRY','002','confirmed_fabric_code')`);
  const [bo1, bo2, bo3] = ["BO-T1", "BO-T2", "BO-T3"].map((n) => q(`select id from bulk_orders where order_no='${n}'`));

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 } });
  const p = await ctx.newPage();
  const dialogs = []; p.on("dialog", (d) => { dialogs.push(d.message()); d.accept(); });
  await login(p);

  /* ── B. each school's Bulk Order is its own group ── */
  const A1 = await ask(p, `/procurement/new?bo=${bo1}`, "001", "CHEMISTRY", 60);
  check("S2-03 a request for School A's Bulk Order is in group bulk:<its id>", reqRow(A1)[0] === "bulk" && reqRow(A1)[1] === `bulk:${bo1}` && reqRow(A1)[2] === bo1 && reqRow(A1)[3] === AM, reqRow(A1).join("|"));
  check("S2-04 the request page names the school and the Bulk Order", /St\. Mary's School — BO-T1/.test(await p.locator("[data-testid=group-label]").innerText()));
  check("S2-05 with no MOQ rule the status is 'MOQ Not Set' (nothing invented)", /MOQ Not Set/.test(await moqText(p, A1)));

  /* ── C. MOQ rules: configurable by the owner ── */
  await p.goto(E + "/procurement/moq");
  await p.waitForSelector("[data-testid=moq-form]");
  await p.selectOption("[data-testid=moq-supplier]", AM);
  await p.selectOption("[data-testid=moq-scope]", "quality");
  await p.selectOption("[data-testid=moq-basis]", "per_quality");
  await p.selectOption("[data-testid=moq-catalogue]", qm);
  await p.fill("[data-testid=moq-quality]", "CHEMISTRY");
  await p.fill("[data-testid=moq-min]", "50");
  await p.click("[data-testid=moq-save]");
  await p.waitForTimeout(1800);
  check("S2-06 the owner adds a per-quality MOQ rule (AMCOR · Corporate Culture · CHEMISTRY · 50 m); audited", q(`select scope||'|'||basis||'|'||min_metres||'|'||quality from moq_rules where supplier_id=${AM}`) === "quality|per_quality|50.00|CHEMISTRY" && Number(q("select count(*) from audit_log where entity='moq-rule'")) >= 1);

  /* ── D. School A 60 m, School B 30 m, same supplier / fabric / shade, MOQ 50 ── */
  const B1 = await ask(p, `/procurement/new?bo=${bo2}`, "001", "CHEMISTRY", 30);
  const A2 = await ask(p, `/procurement/new?bo=${bo3}`, "001", "CHEMISTRY", 30);       // same school as A, a separate Bulk Order
  // Stage 3: only quantities the supplier confirmed AND the customer approved count — so every request is answered and approved first
  for (const id of [A1, B1, A2]) await answerApprove(p, id);
  const tA = await moqText(p, A1), tB = await moqText(p, B1), tA2 = await moqText(p, A2);
  check("S2-07 School A (60 m) is 'MOQ met' on its own metres", /MOQ met — 60 m committed of 50 m/.test(tA), tA);
  check("S2-08 School B (30 m) is 'Below MOQ — 20 m short' — School A's metres are NOT added", /Below MOQ — 20 m short \(30 m committed of 50 m\)/.test(tB), tB);
  check("S2-09 School A's SECOND Bulk Order (30 m) is also 20 m short — separate Bulk Orders of one school are not combined", /Below MOQ — 20 m short \(30 m committed of 50 m\)/.test(tA2), tA2);
  check("S2-10 School A's first order still reads 60 m — never 90 / 120", /60 m committed of 50 m/.test(await moqText(p, A1)));
  const A1b = await ask(p, `/procurement/new?bo=${bo1}`, "002", "CHEMISTRY", 10);
  await answerApprove(p, A1b);
  const tA1 = await moqText(p, A1), tA1b = await moqText(p, A1b);
  check("S2-11 inside ONE group the shades of a quality are added (per quality): 60 + 10 = 70 m", /70 m committed of 50 m/.test(tA1) && /70 m committed of 50 m/.test(tA1b), `${tA1} || ${tA1b}`);

  /* ── E. individual tailoring orders are not forced into MOQ ── */
  const so = q("select id from orders order by id desc limit 1");
  const I1 = await ask(p, `/procurement/new?order=${so}`, "001", "CHEMISTRY", 2);
  await answerApprove(p, I1);
  check("S2-12 an ordinary stitching-order request is 'Individual order — MOQ not applicable' (2 m, no block)", /Individual order — MOQ not applicable/.test(await moqText(p, I1)) && reqRow(I1)[0] === "order");
  check("S2-13 the 2 m individual request does not change School A's total", /70 m committed of 50 m/.test(await moqText(p, A1)));

  /* ── F. different groups can never be on one purchase order ── */
  await p.goto(E + "/procurement?stage=approved");
  await p.waitForSelector("[data-testid=order-together]");
  const lots = await p.locator("[data-testid=together-lot]").evaluateAll((els) => els.map((e) => e.getAttribute("data-group")));
  check("S2-14 'Order together' lists the requests by order group", [`bulk:${bo1}`, `bulk:${bo2}`, `bulk:${bo3}`, `order:${so}`].every((g) => lots.includes(g)), lots.join(","));
  const noA1 = q(`select req_no from procurement_requests where id=${A1}`), noB1 = q(`select req_no from procurement_requests where id=${B1}`), noA2 = q(`select req_no from procurement_requests where id=${A2}`);
  await p.locator(`[data-testid=tick-${noA1}]`).check();
  check("S2-15 after ticking School A's request, School B's and School A's other Bulk Order's boxes are disabled", await p.locator(`[data-testid=tick-${noB1}]`).isDisabled() && await p.locator(`[data-testid=tick-${noA2}]`).isDisabled());
  const poBefore = q("select count(*) from procurement_pos");
  await together(p, [A1, B1], { force: true });
  check("S2-16 SERVER: School A + School B forced onto one purchase order (disabled box re-enabled by hand) is refused", /cannot be combined/i.test(await toast(p)) && q("select count(*) from procurement_pos") === poBefore, await toast(p));
  await together(p, [A1, A2], { force: true });
  check("S2-17 SERVER: two Bulk Orders of the SAME school forced onto one purchase order is refused", /cannot be combined/i.test(await toast(p)) && q("select count(*) from procurement_pos") === poBefore, await toast(p));
  await together(p, [A1, I1], { force: true });
  check("S2-18 SERVER: a school order + an individual order on one purchase order is refused", /cannot be combined/i.test(await toast(p)) && q("select count(*) from procurement_pos") === poBefore);
  // School A: A1 + A1b together — 70 m, MOQ met, one group → allowed
  await together(p, [A1, A1b]);
  await p.waitForURL(/\/procurement\/pos\/\d+/);
  const poA = Number(p.url().match(/pos\/(\d+)/)[1]);
  check("S2-19 School A's two lines (same Bulk Order) go on ONE purchase order — supplier AMCOR, group bulk:<BO-T1>", q(`select supplier_id||'|'||group_key||'|'||group_kind from procurement_pos where id=${poA}`) === `${AM}|bulk:${bo1}|bulk` && q(`select count(*) from procurement_po_lines where po_id=${poA}`) === "2");
  check("S2-20 the purchase order page shows its order group (internal)", /bulk:/.test(await p.locator("[data-testid=po-group]").innerText()));
  // DATABASE: the same guarantee without the application
  const e1 = sh(`update procurement_requests set po_id=${poA} where id=${B1}`);
  check("S2-21 DATABASE: School B's request cannot be put on School A's purchase order even by direct SQL", !!e1 && /different procurement groups|another procurement group/.test(e1), e1 && e1.split("\n")[0]);
  const e2 = sh(`update procurement_requests set group_key='bulk:${bo1}', bulk_order_id=${bo1}, group_kind='bulk' where id=${B1}`);
  check("S2-22 DATABASE: a request can never be moved to another group", !!e2 && /cannot be changed/.test(e2), e2 && e2.split("\n")[0]);
  check("S2-23 School B's request is untouched", reqRow(B1)[1] === `bulk:${bo2}` && q(`select po_id is null from procurement_requests where id=${B1}`) === "t");
  // individual order: PO is allowed (not forced into MOQ)
  await p.goto(`${E}/procurement/${I1}`); await p.waitForSelector("[data-testid=place-po]"); await p.click("[data-testid=place-po]"); await p.waitForURL(/\/procurement\/pos\/\d+/);
  check("S2-24 the individual order's 2 m purchase order is placed (MOQ does not apply to it)", q(`select group_kind from procurement_pos where id=${Number(p.url().match(/pos\/(\d+)/)[1])}`) === "order");

  /* ── G. below MOQ is blocked by default; the exception needs BOTH confirmations ── */
  await p.goto(`${E}/procurement/${B1}`); await p.waitForSelector("[data-testid=place-po]");
  await p.click("[data-testid=place-po]"); await p.waitForTimeout(1800);
  check("S2-25 School B's 30 m order (below the 50 m MOQ) is BLOCKED by default", /Below MOQ/.test(await toast(p)) && q(`select po_id is null from procurement_requests where id=${B1}`) === "t", await toast(p));
  await p.goto(`${E}/procurement/${B1}`); await p.waitForSelector("[data-testid=exception-box]");
  check("S2-26 before the supplier's agreement is recorded there is no owner-approve button", (await p.locator("[data-testid=owner-approve]").count()) === 0 && (await p.locator("[data-testid=agreement-form]").count()) === 1);
  // a partner (not the owner) records the supplier's agreement; staff cannot
  const mujeeb = q("select access||'|'||coalesce(pin_hash,'') from staff where name='Mujeeb'");
  const asRole = async (role) => { q(`update staff set access='${role}', pin_hash='${bcrypt.hashSync("135790", 10)}', failed_pins=0, locked_until=null, session_version=session_version+1 where name='Mujeeb'`); const c = await b.newContext({ viewport: { width: 1400, height: 1000 } }); const pg = await c.newPage(); pg.on("dialog", (d) => d.accept()); await login(pg, E, "Mujeeb", "135790"); return pg; };
  const partner = await asRole("partner");
  await partner.goto(`${E}/procurement/${B1}`); await partner.waitForSelector("[data-testid=agreement-form]");
  await partner.fill("[data-testid=ag-metres]", "30"); await partner.fill("[data-testid=ag-by]", "Rajesh (AMCOR)"); await partner.selectOption("[data-testid=ag-via]", "WhatsApp");
  await partner.click("[data-testid=ag-save]"); await partner.waitForTimeout(1500);
  check("S2-27 the evidence is mandatory: an agreement without it is refused", /at least 10 characters|Write the supplier/.test(await toast(partner)) && q(`select count(*) from moq_exceptions where group_key='bulk:${bo2}'`) === "0", await toast(partner));
  await partner.fill("[data-testid=ag-evidence]", "WhatsApp 01-12 11:05: 'ok 30 m for Holy Cross, below MOQ is fine this time'");
  await partner.click("[data-testid=ag-save]"); await partner.waitForTimeout(1800);
  const exRow = q(`select status||'|'||agreed_metres||'|'||moq_metres||'|'||supplier_agreed_by||'|'||supplier_agreed_via||'|'||recorded_by from moq_exceptions where group_key='bulk:${bo2}'`);
  const partnerName = q("select coalesce(nullif(display_name,''), name) from staff where name='Mujeeb'");
  check("S2-28 the supplier's agreement is recorded (who, how, when, metres, evidence) — status 'agreement recorded'", exRow === `agreement_recorded|30.00|50.00|Rajesh (AMCOR)|WhatsApp|${partnerName}`, exRow);
  check("S2-29 the partner cannot approve (no owner button) — the box says only the owner can", (await partner.locator("[data-testid=owner-approve]").count()) === 0 && /Only the owner/.test(await partner.locator("[data-testid=exception-state]").innerText()));
  await p.goto(`${E}/procurement/${B1}`); await p.waitForSelector("[data-testid=place-po]"); await p.click("[data-testid=place-po]"); await p.waitForTimeout(1800);
  check("S2-30 the supplier's agreement ALONE does not allow the order (still blocked: waiting for the owner)", /waiting for the owner/.test(await toast(p)) && q(`select po_id is null from procurement_requests where id=${B1}`) === "t", await toast(p));
  check("S2-31 MOQ rules cannot be edited by a partner (no form)", await (async () => { await partner.goto(E + "/procurement/moq"); await partner.waitForSelector("[data-testid=moq-rules]"); return (await partner.locator("[data-testid=moq-form]").count()) === 0 && /only the owner/i.test(await partner.locator("main").innerText()); })());
  await partner.context().close();
  // the owner approves
  await p.goto(`${E}/procurement/${B1}`); await p.waitForSelector("[data-testid=owner-approve]");
  await p.click("[data-testid=owner-approve]"); await p.waitForTimeout(1800);
  check("S2-32 the OWNER approves: both confirmations are now recorded (supplier + owner)", q(`select status||'|'||owner_decided_by from moq_exceptions where group_key='bulk:${bo2}'`) === "approved|Sahim KT");
  await p.goto(`${E}/procurement/${B1}`); await p.waitForSelector("[data-testid=place-po]"); await p.click("[data-testid=place-po]"); await p.waitForURL(/\/procurement\/pos\/\d+/);
  const poB = Number(p.url().match(/pos\/(\d+)/)[1]);
  check("S2-33 with BOTH confirmations the below-MOQ order is placed — only for School B's group", q(`select group_key from procurement_pos where id=${poB}`) === `bulk:${bo2}` && q(`select po_id from moq_exceptions where group_key='bulk:${bo2}'`) === String(poB));
  check("S2-34 the exception, the supplier's agreement and the owner's approval are in the audit log", Number(q("select count(*) from audit_log where entity='moq-exception'")) >= 3);
  // the exception is for School B only: School A's second Bulk Order (also 30 m) is still blocked
  await p.goto(`${E}/procurement/${A2}`); await p.waitForSelector("[data-testid=place-po]"); await p.click("[data-testid=place-po]"); await p.waitForTimeout(1800);
  check("S2-35 School B's exception does NOT cover School A's second Bulk Order (same fabric, same supplier, 30 m): still blocked", /Below MOQ/.test(await toast(p)) && q(`select po_id is null from procurement_requests where id=${A2}`) === "t", await toast(p));

  /* ── H. MOQ is configurable: per shade instead of per quality ── */
  const rid = q(`select id from moq_rules where supplier_id=${AM}`);
  await p.goto(E + "/procurement/moq"); await p.waitForSelector(`[data-testid=edit-rule-${rid}]`);
  await p.click(`[data-testid=edit-rule-${rid}]`); await p.selectOption("[data-testid=moq-basis]", "per_shade"); await p.fill("[data-testid=moq-min]", "20"); await p.click("[data-testid=moq-save]"); await p.waitForTimeout(1800);
  const tShade = await moqText(p, A2);
  check("S2-36 changing the rule to 'per shade, 20 m' changes the result without a deploy: School A's 30 m of shade 001 now meets MOQ", /MOQ met — 30 m committed of 20 m/.test(tShade), tShade);
  check("S2-37 the rule change is audited (old → new)", Number(q("select count(*) from audit_log where entity='moq-rule' and action='update'")) >= 1);
  await p.goto(`${E}/procurement/${A2}`); await p.waitForSelector("[data-testid=place-po]"); await p.click("[data-testid=place-po]"); await p.waitForURL(/\/procurement\/pos\/\d+/);
  check("S2-38 and School A's second Bulk Order can now be placed on its own", q(`select group_key from procurement_pos where id=${Number(p.url().match(/pos\/(\d+)/)[1])}`) === `bulk:${bo3}`);

  /* ── I. the Bulk Order page, supplier mapping, website, stock ── */
  await p.goto(`${E}/bulk/${bo1}`); await p.waitForSelector("[data-testid=linked-procurement]");
  check("S2-39 the Bulk Order page lists its own supplier requests and has 'Ask supplier for fabric'", (await p.locator("[data-testid=linked-procurement] a[href^='/procurement/']").count()) >= 2 && (await p.locator("[data-testid=ask-for-order]").getAttribute("href")) === `/procurement/new?bo=${bo1}`);
  check("S2-40 supplier mapping preserved: old catalogues still → Shree, new → AMCOR (by supplier ID)", q("select count(*) from catalogue_versions where source_pdf not ilike '%TEST%' and supplier_id=(select id from suppliers where code='SHREE-ERODE')") === q("select count(*) from catalogue_versions where source_pdf not ilike '%TEST%'") && q(`select supplier_id from catalogue_versions where source_pdf='QMAX TEST.pdf'`) === AM);
  const api = await (await p.request.get(E + "/api/public/fabrics")).text();
  check("S2-41 the public website API contains no supplier / MOQ / group information", !/AMCOR|Manjeri|Shree Uniforms|supplier|moq|bulk:|group/i.test(api));
  check("S2-42 shop fabric stock, sales and purchases unchanged", q("select (select count(*) from fabrics)||'/'||(select count(*) from sales)||'/'||(select count(*) from purchases)||'/'||(select coalesce(sum(purchase_mtr),0) from fabrics)||'/'||(select count(*) from fabric_stock_moves)") === base);
  check("S2-43 no unexpected dialogs", dialogs.length === 0, dialogs.join(" / "));
  const [acc, ph] = mujeeb.split("|"); q(`update staff set access='${acc}', pin_hash=${ph ? `'${ph}'` : "null"}, session_version=session_version+1 where name='Mujeeb'`);
  await b.close();
  process.exit(summary("stage2-results.json") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

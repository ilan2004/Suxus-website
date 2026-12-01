/**
 * P3 Stage 5 — MOQ at risk after a supplier cuts availability once a purchase order exists (Owner requirement, final review).
 *   1 the PO is flagged "Shortfall / MOQ at risk"        2 only the owner / partner can resolve it
 *   3 the supplier's updated confirmation + the customer's re-approval are recorded
 *   4 going ahead below MOQ needs the supplier's agreement, a reason, the customer's re-approval AND the OWNER's approval + reason — all audited
 *   5 final receipt confirmation is refused while the condition is unresolved
 * Needs a production build on a LOCAL test copy migrated to 0044 (see tests/README.md).
 */
const { chromium } = require("playwright");
const { DB, E, q, check, summary, login, toast } = require("../lib");
const H = require("./procurement-helpers");
const { execSync } = require("node:child_process");
const bcrypt = require("bcryptjs");
const sh = (sql) => { try { execSync(`psql "${DB}" -At -v ON_ERROR_STOP=1`, { input: sql, stdio: ["pipe", "pipe", "pipe"] }); return null; } catch (e) { return String(e.stderr); } };
const row = (id, cols) => q(`select ${cols} from procurement_requests where id=${id}`);

(async () => {
  const AM = q("select id from suppliers where code='AMCOR-MANJERI'");
  q(`delete from procurement_requests where catalogue_item_id in (select id from catalogue_items where record_id like 'TEST5-%'); delete from moq_exceptions; delete from moq_rules where supplier_id=${AM};`);
  q(`update catalogue_items set printed_identifier='X-'||printed_identifier where (record_id like 'TEST-%' or record_id like 'TEST3-%' or record_id like 'TEST4-%') and printed_identifier not like 'X-%'`);
  q(`delete from catalogue_items where record_id like 'TEST5-%'; delete from catalogue_versions where source_pdf like '%TEST5%'; delete from bulk_orders where order_no like 'BO-W%';`);
  q(`insert into bulk_orders (order_no, date, institution) values ('BO-W1', current_date, 'Holy Cross School'), ('BO-W2', current_date, 'St. Mary''s School'), ('BO-W3', current_date, 'Green Valley School')`);
  q(`insert into catalogue_versions (supplier_name, source_pdf, version_label, supplier_id, brand_name, catalogue_name, supplier_assignment) values ('Qmax World','QMAX TEST5.pdf','Original',${AM},'Qmax World','Corporate Culture','assigned')`);
  const qm = q("select id from catalogue_versions where source_pdf='QMAX TEST5.pdf'");
  q(`insert into catalogue_items (record_id, version_id, source_page, collection_name, printed_identifier, identifier_type) values ('TEST5-1',${qm},12,'CHEMISTRY','001','confirmed_fabric_code'),('TEST5-2',${qm},12,'CHEMISTRY','002','confirmed_fabric_code')`);
  q(`insert into moq_rules (supplier_id, scope, catalogue_version_id, quality, basis, min_metres, created_by) values (${AM},'quality',${qm},'CHEMISTRY','per_quality',50,'test')`);
  const [w1, w2, w3] = ["BO-W1", "BO-W2", "BO-W3"].map((n) => q(`select id from bulk_orders where order_no='${n}'`));
  check("S5-00 migration 0044: after_po / reason / customer_reapproved on moq_exceptions + the CHECK exist", q("select count(*) from information_schema.columns where table_name='moq_exceptions' and column_name in ('after_po','reason','customer_reapproved')") === "3" && q("select count(*) from pg_constraint where conname='moq_exceptions_after_po_reason'") === "1");

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 } }); const p = await ctx.newPage(); p.on("dialog", (d) => d.accept());
  await login(p);
  const mujeeb = q("select access||'|'||coalesce(pin_hash,'') from staff where name='Mujeeb'");
  const asRole = async (role) => { q(`update staff set access='${role}', pin_hash='${bcrypt.hashSync("135790", 10)}', failed_pins=0, locked_until=null, session_version=session_version+1 where name='Mujeeb'`); const c = await b.newContext({ viewport: { width: 1400, height: 1000 } }); const pg = await c.newPage(); pg.on("dialog", (d) => d.accept()); await login(pg, E, "Mujeeb", "135790"); return pg; };
  const recordAll = async (pg, po) => { await pg.goto(`${E}/procurement/pos/${po}`); await pg.waitForSelector("[data-testid=receipt-box]"); for (const l of q(`select id||':'||metres from procurement_po_lines where po_id=${po} order by id`).split("\n")) { const [id, m] = l.split(":"); await pg.fill(`[data-testid=got-${id}]`, m); } await pg.click("[data-testid=record-receipt]"); await pg.waitForTimeout(1700); };
  const confirm = async (po) => { await p.goto(`${E}/procurement/pos/${po}`); await p.waitForSelector("[data-testid=po-receive]"); await p.click("[data-testid=po-receive]"); await p.waitForTimeout(1900); return await toast(p); };

  /* ── scenario 1: supplier cuts the OTHER 40 m after the PO → group 40 m < 50 m MOQ ── */
  const r1 = await H.ask(p, `/procurement/new?bo=${w1}`, "001", "CHEMISTRY", 40), r2 = await H.ask(p, `/procurement/new?bo=${w1}`, "002", "CHEMISTRY", 40);
  for (const id of [r1, r2]) { await H.answer(p, id, "available"); await H.approve(p, id, 150, 40); }
  const PO = await H.together(p, [r1]);
  check("S5-01 a 40 m PO is allowed while the group's committed total (40 + 40) meets the 50 m MOQ", !!PO);
  await H.answer(p, r2, "partial", 5);
  check("S5-02 supplier cuts the other line to 5 m → its approval is withdrawn, the group is at 40 m < 50 m: the ORDERED line is flagged moq_at_risk", row(r2, "customer_approved_at is null") === "t" && row(r1, "supply_flag") === "moq_at_risk");
  await p.goto(`${E}/procurement/pos/${PO}`); await p.waitForSelector("[data-testid=po-flags]");
  check("S5-03 the PO page says 'Shortfall / MOQ at risk' and names the line and the shortfall", /Shortfall \/ MOQ at risk/.test(await p.locator("[data-testid=po-flags]").innerText()) && /MOQ at risk/.test(await p.locator("[data-testid=po-flag][data-flag=moq_at_risk]").innerText()) && /10 m short/.test(await p.locator("[data-testid=po-flag]").innerText()));
  await p.goto(`${E}/procurement`); await p.waitForSelector("[data-testid=flag-banner]");
  check("S5-04 the Supplier orders list shows the attention banner and the card badge", (await p.locator("[data-testid=card-flag][data-flag=moq_at_risk]").count()) >= 1);

  /* ── staff may record what arrived, but the PO cannot be CLOSED while unresolved ── */
  const staff = await asRole("staff");
  await recordAll(staff, PO);
  const t0 = await confirm(PO);
  check("S5-05 final confirmation is REFUSED while MOQ at risk is unresolved (even with the full quantity recorded)", /cannot be closed yet/.test(t0) && /MOQ at risk/.test(t0) && q(`select status from procurement_pos where id=${PO}`) === "placed", t0);
  await staff.goto(`${E}/procurement/${r1}`); await staff.waitForSelector("[data-testid=request-head]");
  check("S5-06 STAFF cannot resolve it: no agreement form, no approve button — only 'ask the owner / a partner'", (await staff.locator("[data-testid=agreement-form]").count()) === 0 && (await staff.locator("[data-testid=owner-approve]").count()) === 0);
  await staff.context().close();

  /* ── partner: records the supplier's updated confirmation + customer re-approval + reason ── */
  const partner = await asRole("partner");
  await partner.goto(`${E}/procurement/${r1}`); await partner.waitForSelector("[data-testid=agreement-form]");
  await partner.fill("[data-testid=ag-metres]", "40"); await partner.fill("[data-testid=ag-by]", "Rajesh (AMCOR)");
  await partner.fill("[data-testid=ag-evidence]", "WhatsApp 01-12 16:20: 'second shade stock sold; first shade 40 m is fine'");
  await partner.click("[data-testid=ag-save]"); await partner.waitForTimeout(1500);
  check("S5-07 a reason is mandatory once a PO exists", /write why it goes ahead/i.test(await toast(partner)) && q(`select count(*) from moq_exceptions where group_key='bulk:${w1}'`) === "0", await toast(partner));
  await partner.fill("[data-testid=ag-reason]", "customer accepts the school order in two lots"); await partner.click("[data-testid=ag-save]"); await partner.waitForTimeout(1500);
  check("S5-08 the customer's re-approval must be confirmed too", /re-approved/i.test(await toast(partner)) && q(`select count(*) from moq_exceptions where group_key='bulk:${w1}'`) === "0", await toast(partner));
  await partner.check("[data-testid=ag-customer]");
  const agCap = await H.capture(partner, () => partner.click("[data-testid=ag-save]"));
  check("S5-09 supplier's updated confirmation (who / how / when / evidence), reason and customer re-approval are recorded — status 'agreement recorded'", q(`select status||'|'||after_po||'|'||customer_reapproved||'|'||reason from moq_exceptions where group_key='bulk:${w1}'`) === "agreement_recorded|true|true|customer accepts the school order in two lots", q(`select status||'|'||after_po from moq_exceptions where group_key='bulk:${w1}'`));
  check("S5-10 still flagged: the supplier's agreement ALONE does not resolve it", row(r1, "supply_flag") === "moq_at_risk");
  const t1 = await confirm(PO);
  check("S5-11 final confirmation still REFUSED while the owner has not approved", /cannot be closed yet/.test(t1) && q(`select status from procurement_pos where id=${PO}`) === "placed", t1);
  check("S5-12 the partner has no owner-approve button", (await partner.locator("[data-testid=owner-approve]").count()) === 0);
  const exId = q(`select id from moq_exceptions where group_key='bulk:${w1}'`);
  const e1 = sh(`insert into moq_exceptions (group_key, supplier_id, unit_key, unit_label, moq_metres, agreed_metres, status, supplier_agreed_by, supplier_agreed_via, supplier_agreed_on, supplier_evidence, after_po) values ('x',${AM},'k','l',50,10,'void','a','b',current_date,'e',true)`);
  check("S5-13 DATABASE: an after-PO exception without a reason / the customer's re-approval is refused", /moq_exceptions_after_po_reason/.test(e1 || ""), (e1 || "ok").split("\n")[0]);
  await partner.context().close();

  /* ── owner: approval needs a reason; approval clears the flag; then the PO can be closed ── */
  await p.goto(`${E}/procurement/${r1}`); await p.waitForSelector("[data-testid=owner-approve]");
  await p.click("[data-testid=owner-approve]"); await p.waitForTimeout(1500);
  check("S5-14 the OWNER's approval needs a written reason when a PO already exists", /owner's reason/i.test(await toast(p)) && q(`select status from moq_exceptions where id=${exId}`) === "agreement_recorded", await toast(p));
  await p.fill("[data-testid=owner-note]", "approved: school accepts the delivery in two lots, supplier agreed in writing");
  await p.click("[data-testid=owner-approve]"); await p.waitForTimeout(1700);
  check("S5-15 owner approved with the reason → the MOQ-at-risk flag is cleared", q(`select status||'|'||owner_decided_by||'|'||owner_note from moq_exceptions where id=${exId}`).startsWith("approved|") && row(r1, "coalesce(supply_flag,'none')") === "none");
  check("S5-16 the whole chain is in the audit log (agreement AFTER a PO, owner's approval + reason)", Number(q("select count(*) from audit_log where entity='moq-exception' and summary like '%AFTER a purchase order%'")) >= 1 && Number(q("select count(*) from audit_log where entity='moq-exception' and summary like '%owner approved%school accepts the delivery%'")) >= 1);
  const t2 = await confirm(PO);
  check("S5-17 after the owner's approval the PO can be closed (received)", q(`select status from procurement_pos where id=${PO}`) === "received", t2);
  const staff2 = await asRole("staff");
  const exBefore = q("select count(*) from moq_exceptions");
  const stRep = await H.replay(staff2.context(), agCap, H.withBody(agCap, (a) => { a.requestId = r1; }));
  check("S5-17b SERVER: STAFF replaying 'record the supplier's agreement' is refused", /Only the owner or a partner can record/.test(stRep) && q("select count(*) from moq_exceptions") === exBefore, H.errOf(stRep));
  await staff2.context().close();

  /* ── scenario 2: the owner REJECTS → stays blocked; then the supplier restocks and the customer re-approves → resolved without any exception ── */
  const s1 = await H.ask(p, `/procurement/new?bo=${w2}`, "001", "CHEMISTRY", 40), s2 = await H.ask(p, `/procurement/new?bo=${w2}`, "002", "CHEMISTRY", 40);
  for (const id of [s1, s2]) { await H.answer(p, id, "available"); await H.approve(p, id, 150, 40); }
  const PO2 = await H.together(p, [s1]);
  await H.answer(p, s2, "partial", 5);
  check("S5-18 (second group) cut again → flagged", row(s1, "supply_flag") === "moq_at_risk");
  const pa = await asRole("partner");
  await pa.goto(`${E}/procurement/${s1}`); await pa.waitForSelector("[data-testid=agreement-form]");
  await pa.fill("[data-testid=ag-metres]", "40"); await pa.fill("[data-testid=ag-by]", "Rajesh (AMCOR)"); await pa.fill("[data-testid=ag-evidence]", "WhatsApp 01-12 17:00: 'ok for 40 m'");
  await pa.fill("[data-testid=ag-reason]", "trying a lower lot"); await pa.check("[data-testid=ag-customer]");
  const agCap2 = await H.capture(pa, () => pa.click("[data-testid=ag-save]"));
  void agCap2;
  await p.goto(`${E}/procurement/${s1}`); await p.waitForSelector("[data-testid=owner-reject]");
  await p.fill("[data-testid=owner-note]", "no — we will top up instead");
  const decCap = await H.capture(p, () => p.click("[data-testid=owner-reject]"));
  const s1ex = q(`select id from moq_exceptions where group_key='bulk:${w2}'`);
  check("S5-18b the owner's rejection is recorded", q(`select status from moq_exceptions where id=${s1ex}`) === "rejected");
  await pa.goto(`${E}/procurement/${s1}`); await pa.waitForSelector("[data-testid=request-head]");
  check("S5-18c a partner has no approve / reject buttons", (await pa.locator("[data-testid=owner-reject]").count()) === 0);
  const stDec = await H.replay(pa.context(), decCap, JSON.stringify([{ id: exId, approve: true, note: "partner trying to approve" }]));
  check("S5-18d SERVER: a PARTNER replaying the owner's decision is refused", /Only the owner can approve/.test(stDec), H.errOf(stDec));
  await pa.context().close();
  const t3 = await confirm(PO2);
  check("S5-19 owner REJECTED: the flag stays and the PO still cannot be closed", row(s1, "supply_flag") === "moq_at_risk" && /cannot be closed yet/.test(t3) && q(`select status from procurement_pos where id=${PO2}`) === "placed", t3);
  await H.answer(p, s2, "available", 500);           // the supplier restocks: updated confirmation
  await H.approve(p, s2, 150, 40);                    // the customer re-approves
  check("S5-20 the supplier's NEW confirmation + the customer's re-approval restore the MOQ → flag cleared with no exception", row(s1, "coalesce(supply_flag,'none')") === "none");
  const st3 = await asRole("staff"); await recordAll(st3, PO2); await st3.context().close();
  await confirm(PO2);
  check("S5-21 the PO is then closed normally", q(`select status from procurement_pos where id=${PO2}`) === "received");

  /* ── scenario 3: a supplier SHORTFALL also blocks closing; the amend (supplier re-confirmed + customer re-approved) resolves it ── */
  const u1 = await H.ask(p, `/procurement/new?bo=${w3}`, "001", "CHEMISTRY", 60);
  await H.answer(p, u1, "available"); await H.approve(p, u1, 150, 60);
  const PO3 = await H.together(p, [u1]);
  await H.answer(p, u1, "partial", 50);   // 60 ordered, supplier now says 50 (still ≥ MOQ 50)
  check("S5-22 supplier cuts an ordered line (60 → 50 m): flagged shortfall_on_po", row(u1, "supply_flag||'|'||supply_flag_mtr") === "shortfall_on_po|10.00");
  const ln = q(`select id from procurement_po_lines where po_id=${PO3}`);
  const st4 = await asRole("staff"); await st4.goto(`${E}/procurement/pos/${PO3}`); await st4.waitForSelector("[data-testid=receipt-box]"); await st4.fill(`[data-testid=got-${ln}]`, "50"); await st4.click("[data-testid=record-receipt]"); await st4.waitForTimeout(1600); await st4.context().close();   // only 50 m actually arrived
  const t4 = await confirm(PO3);
  check("S5-23 a shortfall blocks final confirmation too", /cannot be closed yet/.test(t4) && /supplier shortfall/.test(t4) && q(`select status from procurement_pos where id=${PO3}`) === "placed", t4);
  await p.goto(`${E}/procurement/pos/${PO3}`); await p.waitForSelector("[data-testid=amend-box]");
  await p.fill(`[data-testid=amend-m-${ln}]`, "50"); await p.fill(`[data-testid=amend-why-${ln}]`, "supplier has only 50 m"); await p.check(`[data-testid=amend-ok-${ln}]`);
  await p.click(`[data-testid=amend-go-${ln}]`); await p.waitForTimeout(1800);
  check("S5-24 amend (supplier re-confirmed + customer re-approved + reason) resolves it; history keeps 60 → 50", row(u1, "coalesce(supply_flag,'none')") === "none" && q(`select old_metres||'>'||new_metres from procurement_po_line_changes where po_line_id=${ln}`) === "60.00>50.00");
  await confirm(PO3);
  check("S5-25 and the PO closes once the shortfall is resolved", q(`select status from procurement_pos where id=${PO3}`) === "received");
  const [acc, ph] = mujeeb.split("|"); q(`update staff set access='${acc}', pin_hash=${ph ? `'${ph}'` : "null"}, session_version=session_version+1 where name='Mujeeb'`);
  await b.close();
  process.exit(summary("stage5-results.json") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

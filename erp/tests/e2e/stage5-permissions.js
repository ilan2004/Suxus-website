/**
 * P3 Stage 5 — permission matrix: owner / partner / staff, enforced by the SERVER (requests captured from the owner's screen and REPLAYED as the other roles),
 * plus page access and the sentinel-rate check with a partner as the positive control.
 */
const { chromium } = require("playwright");
const { E, q, check, summary, login } = require("../lib");
const H = require("./procurement-helpers");
const bcrypt = require("bcryptjs");

(async () => {
  const AM = q("select id from suppliers where code='AMCOR-MANJERI'");
  q(`delete from procurement_requests where catalogue_item_id in (select id from catalogue_items where record_id like 'TEST6-%'); delete from moq_exceptions; delete from moq_rules where supplier_id=${AM};`);
  q(`update catalogue_items set printed_identifier='X-'||printed_identifier where record_id ~ '^TEST[0-9]*-' and record_id not like 'TEST6-%' and printed_identifier not like 'X-%'`);
  q(`delete from catalogue_items where record_id like 'TEST6-%'; delete from catalogue_versions where source_pdf like '%TEST6%'; delete from bulk_orders where order_no like 'BO-X%';`);
  q(`insert into bulk_orders (order_no, date, institution) values ('BO-X1', current_date, 'Holy Cross School')`);
  q(`insert into catalogue_versions (supplier_name, source_pdf, version_label, supplier_id, brand_name, catalogue_name, supplier_assignment) values ('Qmax World','QMAX TEST6.pdf','Original',${AM},'Qmax World','Corporate Culture','assigned')`);
  const qm = q("select id from catalogue_versions where source_pdf='QMAX TEST6.pdf'");
  q(`insert into catalogue_items (record_id, version_id, source_page, collection_name, printed_identifier, identifier_type) values ('TEST6-1',${qm},12,'CHEMISTRY','001','confirmed_fabric_code'),('TEST6-2',${qm},12,'CHEMISTRY','002','confirmed_fabric_code'),('TEST6-3',${qm},12,'CHEMISTRY','003','confirmed_fabric_code')`);
  q(`insert into moq_rules (supplier_id, scope, catalogue_version_id, quality, basis, min_metres, created_by) values (${AM},'quality',${qm},'CHEMISTRY','per_quality',50,'test')`);
  const bo = q("select id from bulk_orders where order_no='BO-X1'");
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 } }); const p = await ctx.newPage(); p.on("dialog", (d) => d.accept());
  await login(p);
  const mujeeb = q("select access||'|'||coalesce(pin_hash,'') from staff where name='Mujeeb'");
  const asRole = async (role) => { q(`update staff set access='${role}', pin_hash='${bcrypt.hashSync("135790", 10)}', failed_pins=0, locked_until=null, session_version=session_version+1 where name='Mujeeb'`); const c = await b.newContext({ viewport: { width: 1400, height: 1000 } }); const pg = await c.newPage(); pg.on("dialog", (d) => d.accept()); await login(pg, E, "Mujeeb", "135790"); return pg; };
  const ids = [];
  for (const [c] of [["001"], ["002"], ["003"], ["001"]]) { ids.push(await H.ask(p, `/procurement/new?bo=${bo}`, c, "CHEMISTRY", 60)); await H.answer(p, ids.at(-1), "available", 500, "387.37"); }
  const [r1, r2, r3, r4] = ids;
  await p.goto(`${E}/procurement/${r1}`); await p.waitForSelector("[data-testid=customer-box]"); await p.fill("[data-testid=sell-rate]", "641.41");
  const apprCap = await H.capture(p, () => p.click("[data-testid=cust-approve]"));
  check("S5P-00 the owner approved r1 (action captured for replay)", q(`select approved_metres from procurement_requests where id=${r1}`) === "60.00");
  const staff = await asRole("staff");
  const sA = await H.replay(staff.context(), apprCap, H.withBody(apprCap, (a) => { a.id = r2; a.version = undefined; }));
  check("S5P-01 SERVER: STAFF cannot set the customer's price / approval", /Only the owner or a partner can set the price/.test(sA) && q(`select customer_approved_at is null from procurement_requests where id=${r2}`) === "t", H.errOf(sA));
  await staff.context().close();
  const partner = await asRole("partner");
  const pA = await H.replay(partner.context(), apprCap, H.withBody(apprCap, (a) => { a.id = r2; a.version = undefined; }));
  check("S5P-02 SERVER: a PARTNER can (positive control)", H.okOf(pA) && q(`select approved_metres from procurement_requests where id=${r2}`) === "60.00", H.errOf(pA));
  await p.goto(`${E}/procurement/${r1}`); await p.waitForSelector("[data-testid=place-po]");
  const poCap = await H.capture(p, () => p.click("[data-testid=place-po]"));
  const poR1 = q(`select po_id from procurement_requests where id=${r1}`);
  check("S5P-03 the owner placed a PO for r1 (group total 120 m ≥ MOQ; action captured)", poR1 !== "" && /^\d+$/.test(poR1));
  await H.approve(p, r3, 641.41, 60);
  const staff2 = await asRole("staff");
  const sP = await H.replay(staff2.context(), poCap, H.withBody(poCap, (a) => { a.requestIds = [r3]; a.versions = undefined; }));
  check("S5P-04 SERVER: STAFF cannot place a purchase order", /Only the owner or a partner can place a purchase order/.test(sP) && q(`select po_id is null from procurement_requests where id=${r3}`) === "t", H.errOf(sP));
  const sMoq = await staff2.request.get(E + "/procurement/moq");
  await staff2.goto(E + "/settings"); const settingsStaff = await staff2.evaluate(() => document.body.innerText.slice(0, 200));
  check("S5P-05 STAFF page access: MOQ rules readable (200); Settings is not available to staff", sMoq.status() === 200 && /not found|404/i.test(settingsStaff), `${sMoq.status()} ${settingsStaff.replace(/\s+/g, " ").slice(0, 60)}`);
  await staff2.context().close();
  const pP = await H.replay(partner.context(), poCap, H.withBody(poCap, (a) => { a.requestIds = [r3]; a.versions = undefined; }));
  check("S5P-06 SERVER: a PARTNER can place a purchase order (positive control)", H.okOf(pP) && q(`select po_id is not null from procurement_requests where id=${r3}`) === "t", H.errOf(pP));
  const pg = await partner.request.get(E + `/procurement/${r1}`); const html = await pg.text();
  check("S5P-07 the PARTNER sees the supplier / selling rates (positive control for the rate-security tests)", html.includes("387.37") && html.includes("641.41"));
  const sMoqP = await partner.request.get(E + "/procurement/moq"); await partner.goto(E + "/procurement/moq"); await partner.waitForSelector("[data-testid=moq-rules]");
  check("S5P-08 a PARTNER can view the MOQ rules but not change them (no form, no Edit / Delete)", sMoqP.status() === 200 && (await partner.locator("[data-testid=moq-form]").count()) === 0 && (await partner.locator("[data-testid^=edit-rule-]").count()) === 0 && (await partner.locator("[data-testid^=delete-rule-]").count()) === 0);
  await partner.context().close();
  const [acc, ph] = mujeeb.split("|"); q(`update staff set access='${acc}', pin_hash=${ph ? `'${ph}'` : "null"}, session_version=session_version+1 where name='Mujeeb'`);
  void r4;
  await b.close();
  process.exit(summary("stage5-permissions-results.json") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

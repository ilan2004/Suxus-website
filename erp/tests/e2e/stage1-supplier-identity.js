/**
 * P3 Stage 1 — supplier identity and mapping (Owner decisions 01-12-2026).
 * Needs: a production build running at TEST_BASE_URL on a LOCAL test copy of the database that has migration 0040 applied
 * (and the old catalogues imported), Playwright installed. See tests/README.md.
 */
const { chromium } = require("playwright");
const { execSync } = require("node:child_process");
const path = require("node:path");
const { DB, E, q, check, summary, login, toast } = require("../lib");

async function pick(p, href, query, hitText, metres) {
  await p.goto(E + href);
  await p.waitForSelector("[data-testid=metres]");
  await p.fill("[data-testid=cat-search]", query);
  await p.waitForSelector("[data-testid=cat-hit]");
  await p.locator("[data-testid=cat-hit]", { hasText: hitText }).first().click();
  await p.waitForSelector("[data-testid=picked]");
}
async function save(p, metres) {
  await p.fill("[data-testid=metres]", String(metres));
  await p.click("[data-testid=create-request]");
  await p.waitForURL(/\/procurement\/\d+$/);
  await p.waitForSelector("[data-testid=request-head]");
  return Number(p.url().match(/procurement\/(\d+)/)[1]);
}
async function answerAndApprove(p, id, rate, sell, mtr = 30) {
  await p.goto(`${E}/procurement/${id}`);
  await p.waitForSelector("[data-testid=answer-box]");
  await p.click("[data-testid=ans-available]");
  await p.fill("[data-testid=ans-mtr]", String(mtr));
  await p.fill("[data-testid=ans-rate]", String(rate));
  await p.fill("[data-testid=ans-lead]", "2");
  await p.click("[data-testid=save-answer]");
  await p.waitForTimeout(1800);
  await p.fill("[data-testid=sell-rate]", String(sell));
  await p.click("[data-testid=cust-approve]");
  await p.waitForTimeout(1800);
}
const row = (id) => q(`select coalesce(supplier_id::text,'-')||'|'||supplier_name||'|'||coalesce(brand_name,'-')||'|'||coalesce(catalogue_name,'-')||'|'||coalesce(quality,'-')||'|'||fabric_code from procurement_requests where id=${id}`).split("|");

(async () => {
  const base = q("select (select count(*) from fabrics)||'/'||(select count(*) from sales)||'/'||(select count(*) from purchases)||'/'||(select coalesce(sum(purchase_mtr),0) from fabrics)||'/'||(select count(*) from fabric_stock_moves)");
  const SH = q("select id from suppliers where code='SHREE-ERODE'"), AM = q("select id from suppliers where code='AMCOR-MANJERI'");

  /* ── A. supplier master and mapping (database) ── */
  check("S1-01 two master suppliers exist with stable codes and exact names", !!SH && !!AM && q(`select name from suppliers where id=${SH}`) === "Shree Uniforms, Erode" && q(`select name from suppliers where id=${AM}`) === "AMCOR, Manjeri");
  const nOld = q("select count(*) from catalogue_versions where source_pdf not ilike '%TEST%'");
  check("S1-02 every old catalogue is linked to Shree Uniforms, Erode by supplier ID", nOld !== "0" && q(`select count(*) from catalogue_versions where source_pdf not ilike '%TEST%' and supplier_id=${SH} and supplier_assignment='assigned'`) === nOld, `${nOld} catalogues`);
  check("S1-03 brand kept apart from supplier (Darshan Valji / Mukesh / Sparsh stay brands; supplier is Shree)", q("select count(*) from catalogue_versions v where source_pdf ilike '%DARSHAN VALJI%' and brand_name='Darshan Valji'") === "2" && q("select brand_name from catalogue_versions where source_pdf ilike 'MINI EXPRESS%'") === "Shree Uniforms");
  check("S1-04 the importer's source label is kept unchanged", q("select supplier_name from catalogue_versions where source_pdf ilike 'MINI EXPRESS%'") === "Mini Express" && q("select supplier_name from catalogue_versions where source_pdf ilike 'MUKESH UNIFORMS.pdf'") === "Mukesh Uniforms");
  check("S1-05 every mapping change is in the audit log", Number(q("select count(*) from audit_log where entity='catalogue-version' and summary like '%Owner-approved mapping%'")) >= Number(nOld));
  execSync("npx tsx scripts/migrate.ts", { cwd: path.join(__dirname, "../.."), env: { ...process.env, DATABASE_URL: DB }, stdio: "ignore" });
  check("S1-06 running the migration again is idempotent: no duplicate masters", q("select count(*) from suppliers where code is not null") === "2");
  // test fixtures: Accord (pending identification) and a NEW catalogue (AMCOR) with the same code 001 under two qualities
  q(`delete from procurement_requests where fabric_code in ('ACC-501','001') and catalogue_item_id in (select id from catalogue_items where record_id like 'TEST-%')`);
  q(`delete from catalogue_items where record_id like 'TEST-%'; delete from catalogue_versions where source_pdf like '%TEST%';`);
  q(`insert into catalogue_versions (supplier_name, source_pdf, version_label, supplier_id, brand_name, catalogue_name, supplier_assignment, supplier_basis) values ('Accord','ACCORD TEST.pdf','Original',null,'Accord','Accord Suitings','pending_identification','Accord — supplier not yet identified'),('Qmax World','QMAX TEST.pdf','Original',${AM},'Qmax World','Corporate Culture','assigned','Owner-approved mapping 01-12-2026')`);
  const acc = q("select id from catalogue_versions where source_pdf='ACCORD TEST.pdf'"), qm = q("select id from catalogue_versions where source_pdf='QMAX TEST.pdf'");
  q(`insert into catalogue_items (record_id, version_id, source_page, collection_name, printed_identifier, identifier_type) values ('TEST-ACC-1',${acc},1,'ACCORD QUALITY X','ACC-501','confirmed_fabric_code'),('TEST-QM-1',${qm},12,'CHEMISTRY','001','confirmed_fabric_code'),('TEST-QM-2',${qm},13,'IMPRESSIVE','001','confirmed_fabric_code')`);

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 } });
  const p = await ctx.newPage();
  const dialogs = [];
  p.on("dialog", (d) => { dialogs.push(d.message()); d.accept(); });
  await login(p);

  /* ── B. catalogue page ── */
  await p.goto(E + "/procurement/catalogue");
  await p.waitForSelector("[data-testid=supplier-list]");
  const groups = await p.locator("[data-testid=supplier-group]").allInnerTexts();
  check("S1-07 catalogues are grouped by the real supplier", groups.includes("Shree Uniforms, Erode") && groups.includes("AMCOR, Manjeri"), groups.join(" / "));
  check("S1-08 an unassigned catalogue (Accord) is shown as pending identification", groups.some((g) => /Supplier not assigned — pending identification/.test(g)));
  check("S1-09 brand labels are shown beside each catalogue", (await p.locator("[data-testid=brand-label]").allInnerTexts()).some((t) => /Brand: Darshan Valji/.test(t)));
  await p.screenshot({ path: "s1_catalogues.png", fullPage: true });

  /* ── C. ask from a catalogue: supplier, brand, catalogue and quality come from the catalogue ── */
  const so = q("select id from orders order by id desc limit 1");
  await pick(p, `/procurement/new?order=${so}`, "60206", "60206");
  const pickedTxt = await p.locator("[data-testid=picked]").innerText();
  check("S1-10 the chosen fabric shows supplier Shree Uniforms, Erode and brand / catalogue / quality", /Shree Uniforms, Erode/.test(pickedTxt) && /Brand Shree Uniforms/.test(pickedTxt) && /MiniXpress/.test(pickedTxt), pickedTxt.replace(/\n/g, " | "));
  const rA = await save(p, 1.6);
  const a = row(rA);
  check("S1-11 request carries supplier ID = Shree, name derived from the master, brand, catalogue, quality, code", a[0] === SH && a[1] === "Shree Uniforms, Erode" && a[2] === "Shree Uniforms" && a[3] === "MiniXpress" && a[4] !== "-" && a[5] === "60206", a.join(" | "));
  check("S1-12 the request page shows the supplier and identity", /Shree Uniforms, Erode/.test(await p.locator("[data-testid=req-supplier]").innerText()) && /Brand Shree Uniforms/.test(await p.locator("[data-testid=req-identity]").innerText()));
  await p.screenshot({ path: "s1_request_shree.png", fullPage: true });

  /* ── D. Accord: supplier not assigned; cannot be ordered until assigned; assignment is from the master list ── */
  await pick(p, "/procurement/new", "ACC-501", "ACC-501");
  const accTxt = await p.locator("[data-testid=picked]").innerText();
  check("S1-13 Accord shows 'Supplier not assigned' with a warning", /Supplier not assigned/.test(accTxt) && /cannot be ordered/.test(accTxt));
  const rB = await save(p, 2);
  const bRow = row(rB);
  check("S1-14 Accord request saved with NO supplier ID", bRow[0] === "-" && bRow[1] === "Supplier not assigned" && bRow[2] === "Accord", bRow.join(" | "));
  await answerAndApprove(p, rB, 100, 150);
  await p.waitForSelector("[data-testid=po-box]");
  await p.click("[data-testid=place-po]");
  await p.waitForTimeout(1800);
  check("S1-15 a purchase order for a request with no supplier is refused", /supplier not assigned/i.test(await toast(p)) && q(`select count(*) from procurement_requests where id=${rB} and po_id is not null`) === "0", await toast(p));
  check("S1-16 the owner can assign a supplier from the Suppliers list (box present)", (await p.locator("[data-testid=assign-supplier-box]").count()) === 1);
  await p.selectOption("[data-testid=assign-supplier-select]", AM);
  await p.click("[data-testid=assign-supplier]");
  await p.waitForTimeout(2000);
  check("S1-17 assigned: supplier ID and name set, audit row written", q(`select supplier_id||'|'||supplier_name from procurement_requests where id=${rB}`) === `${AM}|AMCOR, Manjeri` && Number(q(`select count(*) from audit_log where entity='procurement' and entity_id='${rB}' and summary like '%supplier assigned%'`)) === 1);
  await p.reload();
  await p.waitForSelector("[data-testid=po-box]");
  await p.click("[data-testid=place-po]");
  await p.waitForURL(/\/procurement\/pos\/\d+/);
  const poB = Number(p.url().match(/pos\/(\d+)/)[1]);
  check("S1-18 after assignment the PO is placed with supplier ID = AMCOR", q(`select supplier_id||'|'||supplier_name from procurement_pos where id=${poB}`) === `${AM}|AMCOR, Manjeri`);

  /* ── E. typed by hand: supplier only from the master list ── */
  await p.goto(E + "/procurement/new");
  await p.click("[data-testid=toggle-hand]");
  check("S1-19 typed-by-hand has NO free-text supplier box (a list only)", (await p.locator("[data-testid=hand-supplier]").evaluate((e) => e.tagName)) === "SELECT" && (await p.locator("input[data-testid=hand-supplier]").count()) === 0);
  check("S1-20 a request cannot be saved without choosing a supplier", await p.locator("[data-testid=create-request]").isDisabled());
  await p.fill("[data-testid=hand-code]", "HAND-9");
  await p.selectOption("[data-testid=hand-supplier]", AM);
  await p.fill("[data-testid=hand-brand]", "Wocky Tocky");
  await p.fill("[data-testid=hand-catalogue]", "VISTARA");
  await p.fill("[data-testid=hand-quality]", "89 cm 80:20 PV");
  const rH = await save(p, 3);
  const h = row(rH);
  check("S1-21 hand-typed request keeps supplier ID, brand, catalogue and quality", h[0] === AM && h[1] === "AMCOR, Manjeri" && h[2] === "Wocky Tocky" && h[3] === "VISTARA" && h[4] === "89 cm 80:20 PV", h.join(" | "));

  /* ── F. one PO = one supplier (by ID); two catalogues of the SAME supplier can go together ── */
  const hubCode = q("select printed_identifier from catalogue_items where version_id=(select id from catalogue_versions where source_pdf='MINI HUB.pdf') and printed_identifier is not null limit 1");
  await answerAndApprove(p, rA, 210, 290);
  await answerAndApprove(p, rH, 150, 230);
  await pick(p, `/procurement/new?order=${so}`, hubCode, "Mini Hub");   // same stitching order as rA: one order group
  const rC = await save(p, 2.2);
  await answerAndApprove(p, rC, 180, 260);
  const no = (id) => q(`select req_no from procurement_requests where id=${id}`);
  await p.goto(E + "/procurement?stage=approved");
  await p.waitForSelector("[data-testid=order-together]");
  const poBefore = q("select count(*) from procurement_pos");
  await p.click(`[data-testid=tick-${no(rA)}]`);
  await p.locator(`[data-testid=tick-${no(rH)}]`).evaluate((e) => { e.disabled = false; });   // the screen already blocks a second supplier / group; re-enable it to test the SERVER rule
  await p.locator(`[data-testid=tick-${no(rH)}]`).check({ force: true });
  await p.click("[data-testid=together-place]");
  await p.waitForTimeout(2000);
  check("S1-22 Shree + AMCOR requests cannot be on one purchase order", /different suppliers/.test(await toast(p)) && q("select count(*) from procurement_pos") === poBefore, await toast(p));
  await p.click(`[data-testid=tick-${no(rH)}]`);   // untick AMCOR
  await p.click(`[data-testid=tick-${no(rC)}]`);
  await p.click("[data-testid=together-place]");
  await p.waitForURL(/\/procurement\/pos\/\d+/);
  const poA = Number(p.url().match(/pos\/(\d+)/)[1]);
  const lines = q(`select string_agg(catalogue_name||':'||fabric_code, ',' order by id) from procurement_po_lines where po_id=${poA}`);
  check("S1-23 MiniXpress + Mini Hub (same supplier ID) go on ONE purchase order with their own catalogue identity", q(`select supplier_id from procurement_pos where id=${poA}`) === SH && /MiniXpress:60206/.test(lines) && /Mini Hub:/.test(lines), lines);
  const idCells = (await p.locator("[data-testid=po-identity]").allInnerTexts()).join(" / ");
  check("S1-24 the purchase order sheet shows brand · catalogue · quality per line", /MiniXpress/.test(idCells) && /Mini Hub/.test(idCells), idCells);
  await p.screenshot({ path: "s1_po_shree.png", fullPage: true });

  /* ── G. the same code under another quality stays a separate fabric ── */
  await pick(p, "/procurement/new", "001", "CHEMISTRY");
  const rQ1 = await save(p, 5);
  await pick(p, "/procurement/new", "001", "IMPRESSIVE");
  const rQ2 = await save(p, 6);
  const q1 = row(rQ1), q2 = row(rQ2);
  check("S1-25 code 001 under CHEMISTRY and IMPRESSIVE are two separate requests, each with its own quality", rQ1 !== rQ2 && q1[4] === "CHEMISTRY" && q2[4] === "IMPRESSIVE" && q1[5] === "001" && q2[5] === "001" && q1[0] === AM && q2[0] === AM, `${q1.join("|")} // ${q2.join("|")}`);
  await answerAndApprove(p, rQ1, 120, 170);
  await answerAndApprove(p, rQ2, 125, 175);
  await p.goto(`${E}/procurement/${rQ1}`); await p.waitForSelector("[data-testid=po-box]"); await p.click("[data-testid=place-po]"); await p.waitForURL(/\/procurement\/pos\/\d+/);
  const poQ1 = Number(p.url().match(/pos\/(\d+)/)[1]);
  await p.goto(`${E}/procurement/${rQ2}`); await p.waitForSelector("[data-testid=po-box]"); await p.click("[data-testid=place-po]"); await p.waitForURL(/\/procurement\/pos\/\d+/);
  const poQ2 = Number(p.url().match(/pos\/(\d+)/)[1]);
  check("S1-26 each quality has its own purchase order line with its own quality", q(`select quality from procurement_po_lines where po_id=${poQ1}`) === "CHEMISTRY" && q(`select quality from procurement_po_lines where po_id=${poQ2}`) === "IMPRESSIVE" && poQ1 !== poQ2);
  await p.goto(`${E}/procurement/${rQ2}`);
  const histTxt = (await p.locator("[data-testid=code-history]").count()) ? await p.locator("[data-testid=code-history]").innerText() : "";
  check("S1-27 'earlier purchases' of IMPRESSIVE 001 never shows CHEMISTRY 001's purchase", !histTxt.includes(q(`select po_no from procurement_pos where id=${poQ1}`)));
  await p.goto(E + "/procurement/pos?code=001");
  await p.waitForSelector("[data-testid=history]");
  const ids = await p.locator("[data-testid=hist-identity]").allInnerTexts();
  check("S1-28 purchase history by code 001 lists both qualities as separate lines", ids.some((t) => /CHEMISTRY/.test(t)) && ids.some((t) => /IMPRESSIVE/.test(t)), ids.join(" / "));

  /* ── H. changing a catalogue's supplier: audited; old requests keep theirs; new requests follow ── */
  const mev = q("select id from catalogue_versions where source_pdf ilike 'MINI EXPRESS%'");
  await p.goto(E + "/procurement/catalogue");
  await p.waitForSelector("[data-testid=supplier-list]");
  await p.selectOption(`[data-testid=link-${mev}]`, AM);
  await p.waitForTimeout(1800);
  check("S1-29 re-linking a catalogue is audited (old → new supplier ID)", q(`select supplier_id from catalogue_versions where id=${mev}`) === AM && Number(q(`select count(*) from audit_log where entity='catalogue-version' and entity_id='${mev}' and summary like '%${SH} → ${AM}%'`)) >= 1);
  check("S1-30 a request made earlier keeps its supplier (Shree)", row(rA)[0] === SH);
  await pick(p, "/procurement/new", "60206", "60206");
  const rN = await save(p, 1);
  check("S1-31 a NEW request from the re-linked catalogue carries the new supplier", row(rN)[0] === AM);
  await p.goto(E + "/procurement/catalogue");
  await p.waitForSelector("[data-testid=supplier-list]");
  await p.selectOption(`[data-testid=link-${mev}]`, SH);
  await p.waitForTimeout(1500);
  check("S1-32 link restored to Shree", q(`select supplier_id from catalogue_versions where id=${mev}`) === SH);

  /* ── I. lists filter by supplier ID ── */
  await p.goto(E + "/procurement/pos");
  check("S1-33 the purchase-order supplier filter is a list of suppliers (no free text, no spelling variants)", (await p.locator("[data-testid=po-supplier-filter]").evaluate((e) => e.tagName)) === "SELECT");
  await p.goto(`${E}/procurement/pos?supplierId=${SH}`);
  const shreeRows = await p.locator("[data-testid=po-list] tbody tr td:nth-child(2)").allInnerTexts();
  await p.goto(`${E}/procurement/pos?supplierId=${AM}`);
  const amRows = await p.locator("[data-testid=po-list] tbody tr td:nth-child(2)").allInnerTexts();
  check("S1-34 filtering by Shree / AMCOR shows only that supplier's purchase orders", shreeRows.length >= 1 && shreeRows.every((t) => t === "Shree Uniforms, Erode") && amRows.length >= 2 && amRows.every((t) => t === "AMCOR, Manjeri"), `${shreeRows.length} / ${amRows.length}`);

  /* ── J. workflow still works (receive / cancel) ── */
  await p.goto(`${E}/procurement/pos/${poA}`);
  // Stage 4: staff-style recording of what arrived, then the owner's final confirmation
  for (const l of q(`select id||':'||metres from procurement_po_lines where po_id=${poA} order by id`).split("\n")) { const [id, m] = l.split(":"); await p.fill(`[data-testid=got-${id}]`, m); }
  await p.click("[data-testid=record-receipt]"); await p.waitForTimeout(1800);
  await p.click("[data-testid=po-receive]");
  await p.waitForTimeout(2000);
  check("S1-35 receiving a purchase order marks its requests received", q(`select status from procurement_pos where id=${poA}`) === "received" && q(`select count(*) from procurement_requests where po_id=${poA} and received_at is not null`) === "2");
  await p.goto(`${E}/procurement/pos/${poQ2}`);
  await p.fill("[data-testid=po-cancel-reason]", "Test: supplier delayed");
  await p.click("[data-testid=po-cancel]");
  await p.waitForTimeout(2000);
  check("S1-36 cancelling a purchase order returns its request to 'customer approved'", q(`select status from procurement_pos where id=${poQ2}`) === "cancelled" && q(`select po_id is null and customer_approved_at is not null from procurement_requests where id=${rQ2}`) === "t");

  /* ── K. nothing leaks to the website; shop stock untouched ── */
  const api = await (await p.request.get(E + "/api/public/fabrics")).text();
  check("S1-37 the public website fabrics API contains no supplier names", !/AMCOR|Manjeri|Shree Uniforms|Erode|supplier/i.test(api));
  const after = q("select (select count(*) from fabrics)||'/'||(select count(*) from sales)||'/'||(select count(*) from purchases)||'/'||(select coalesce(sum(purchase_mtr),0) from fabrics)||'/'||(select count(*) from fabric_stock_moves)");
  check("S1-38 shop fabric stock, sales and purchases unchanged", after === base, `${base} → ${after}`);
  check("S1-39 no unexpected dialogs", dialogs.length === 0, dialogs.join(" / "));
  await b.close();

  /* ── L. the new code on a database WITHOUT migration 0040 (optional: TEST_BASE_URL_OLD) ── */
  if (process.env.TEST_BASE_URL_OLD) {
    const b2 = await chromium.launch();
    const p2 = await (await b2.newContext()).newPage();
    await login(p2, process.env.TEST_BASE_URL_OLD);
    const r1 = await p2.goto(process.env.TEST_BASE_URL_OLD + "/procurement");
    check("S1-40 on a database without 0040, procurement says 'not in the database yet' and the app still opens", r1.status() === 200 && /not in the database yet/.test(await p2.locator("main").innerText()));
    for (const u of ["/", "/customers", "/orders", "/web-orders", "/measurements", "/sales"]) { const r = await p2.goto(process.env.TEST_BASE_URL_OLD + u); check(`S1-41 old database: ${u} opens`, r.status() === 200); }
    await b2.close();
  }
  process.exit(summary("stage1-results.json") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

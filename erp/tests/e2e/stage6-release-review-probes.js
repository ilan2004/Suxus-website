/**
 * Release-review probes of the MOQ-at-risk workflow (edge cases found by code review):
 *   A the MOQ rule is RAISED after a PO exists   B the MOQ rule is DELETED after a PO exists   C an approved after-PO exception is withdrawn after the PO closed
 * Reports what happens; the checks state the behaviour the owner needs (closing stays blocked / the approval record is kept).
 */
const { chromium } = require("playwright");
const { E, q, check, summary, login, toast } = require("../lib");
const H = require("./procurement-helpers");
const sh = (sql) => { try { q(sql); return null; } catch (e) { return String(e.stderr || e); } };
(async () => {
  const AM = q("select id from suppliers where code='AMCOR-MANJERI'");
  q(`delete from procurement_requests where catalogue_item_id in (select id from catalogue_items where record_id like 'TEST7-%'); delete from moq_exceptions; delete from moq_rules where supplier_id=${AM};`);
  q(`update catalogue_items set printed_identifier='X-'||printed_identifier where record_id ~ '^TEST[0-9]*-' and record_id not like 'TEST7-%' and printed_identifier not like 'X-%'`);
  q(`delete from catalogue_items where record_id like 'TEST7-%'; delete from catalogue_versions where source_pdf like '%TEST7%'; delete from bulk_orders where order_no like 'BO-Y%';`);
  q(`insert into bulk_orders (order_no, date, institution) values ('BO-Y1', current_date, 'A School'), ('BO-Y2', current_date, 'B School'), ('BO-Y3', current_date, 'C School')`);
  q(`insert into catalogue_versions (supplier_name, source_pdf, version_label, supplier_id, brand_name, catalogue_name, supplier_assignment) values ('Qmax World','QMAX TEST7.pdf','Original',${AM},'Qmax World','Corporate Culture','assigned')`);
  const qm = q("select id from catalogue_versions where source_pdf='QMAX TEST7.pdf'");
  q(`insert into catalogue_items (record_id, version_id, source_page, collection_name, printed_identifier, identifier_type) values ('TEST7-1',${qm},12,'CHEMISTRY','001','confirmed_fabric_code'),('TEST7-2',${qm},12,'CHEMISTRY','002','confirmed_fabric_code')`);
  q(`insert into moq_rules (supplier_id, scope, catalogue_version_id, quality, basis, min_metres, created_by) values (${AM},'quality',${qm},'CHEMISTRY','per_quality',50,'test')`);
  const [y1, y2, y3] = ["BO-Y1", "BO-Y2", "BO-Y3"].map((n) => q(`select id from bulk_orders where order_no='${n}'`));
  const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1400, height: 1000 } })).newPage(); p.on("dialog", (d) => d.accept());
  await login(p);
  const recordAll = async (po) => { await p.goto(`${E}/procurement/pos/${po}`); await p.waitForSelector("[data-testid=receipt-box]"); for (const l of q(`select id||':'||metres from procurement_po_lines where po_id=${po} order by id`).split("\n")) { const [id, m] = l.split(":"); await p.fill(`[data-testid=got-${id}]`, m); } await p.click("[data-testid=record-receipt]"); await p.waitForTimeout(1600); };
  const confirm = async (po) => { await p.goto(`${E}/procurement/pos/${po}`); await p.waitForSelector("[data-testid=po-receive]"); await p.click("[data-testid=po-receive]"); await p.waitForTimeout(1800); return await toast(p); };
  const mk = async (bo) => { const a = await H.ask(p, `/procurement/new?bo=${bo}`, "001", "CHEMISTRY", 40), c = await H.ask(p, `/procurement/new?bo=${bo}`, "002", "CHEMISTRY", 40); for (const id of [a, c]) { await H.answer(p, id, "available"); await H.approve(p, id, 150, 40); } return [a, c, await H.together(p, [a])]; };

  /* A — rule raised after the PO */
  const [a1, a2, poA] = await mk(y1);
  q(`update moq_rules set min_metres=100 where supplier_id=${AM}`);
  await recordAll(poA); const tA = await confirm(poA);
  check("PROBE-A the MOQ rule is raised (50 → 100 m) after the PO: closing is refused (the flag is re-derived at closing time)", /cannot be closed yet/.test(tA) && q(`select status from procurement_pos where id=${poA}`) === "placed", tA);
  q(`update moq_rules set min_metres=50 where supplier_id=${AM}`);

  /* B — rule deleted after the PO */
  const [b1, b2, poB] = await mk(y2);
  q(`delete from moq_rules where supplier_id=${AM}`);
  await H.answer(p, b2, "available", 500);   // any event re-derives the flags
  const flagB = q(`select supply_flag from procurement_requests where id=${b1}`);
  await recordAll(poB); const tB = await confirm(poB);
  check("PROBE-B the MOQ rule is DELETED after the PO existed (group is 'MOQ Not Set' again): the PO is flagged and closing is refused", flagB === "moq_at_risk" && /cannot be closed yet/.test(tB) && /MOQ Not Set/.test(tB) && q(`select status from procurement_pos where id=${poB}`) === "placed", `${flagB} ${tB}`);
  q(`insert into moq_rules (supplier_id, scope, catalogue_version_id, quality, basis, min_metres, created_by) values (${AM},'quality',${qm},'CHEMISTRY','per_quality',50,'test')`);
  await H.answer(p, b2, "available", 500);
  const tB2 = await confirm(poB);
  check("PROBE-B2 once the owner records the rule again, the PO closes", q(`select status from procurement_pos where id=${poB}`) === "received", tB2);

  /* C — an approved after-PO exception: keep the owner's record; cannot be withdrawn once a PO was closed under it */
  const [c1, c2, poC] = await mk(y3);
  await H.answer(p, c2, "partial", 5);
  check("PROBE-C0 setup: the group is at risk", q(`select supply_flag from procurement_requests where id=${c1}`) === "moq_at_risk");
  const mkEx = (req, status, note) => q(`insert into moq_exceptions (group_key, bulk_order_id, supplier_id, unit_key, unit_label, moq_metres, agreed_metres, status, supplier_agreed_by, supplier_agreed_via, supplier_agreed_on, supplier_evidence, after_po, reason, customer_reapproved, owner_decided_by, owner_decided_at, owner_note) select group_key, bulk_order_id, supplier_id, 'g='||group_key||'|s='||supplier_id||'|per_quality|v'||catalogue_version_id||'|q='||lower(trim(quality)), 'CHEMISTRY (all shades)', 50, 40, '${status}', 'R', 'Phone', current_date, 'evidence evidence', true, 'a reason', true, 'Sahim KT', now(), '${note}' from procurement_requests where id=${req} returning id`).split("\n")[0];
  const e1 = mkEx(c1, "approved", "OWNER NOTE ONE");
  await H.answer(p, c2, "partial", 5);                 // re-derive: the approved exception covers the group
  await recordAll(poC); const tC = await confirm(poC);
  check("PROBE-C the approved after-PO exception resolves the flag and the PO closes", q(`select status from procurement_pos where id=${poC}`) === "received", tC);
  // a second approved exception (group Y1) withdrawn through the screen keeps the owner's original record
  const [d1, d2, poD] = await mk(q(`select id from bulk_orders where order_no='BO-Y1'`));
  const e2 = mkEx(d1, "approved", "OWNER NOTE TWO");
  await p.goto(`${E}/procurement/${d2}`);
  const cnt = await p.locator("[data-testid=owner-void]").count();
  const capV = cnt ? await H.capture(p, () => p.click("[data-testid=owner-void]")) : null;
  const row2 = q(`select status||'|'||owner_decided_by||'|'||owner_note from moq_exceptions where id=${e2}`);
  check("PROBE-D withdrawing an approved exception keeps who decided and the owner's original words (the withdrawal is appended)", cnt === 1 && /^void\|Sahim KT\|OWNER NOTE TWO — withdrawn by/.test(row2), row2);
  void poD; void d2;
  // the first exception (a PO was closed under it) can no longer be withdrawn — replay the owner's withdraw against it
  const rep = capV ? await H.replay(p.context(), capV, H.withBody(capV, (a) => { a.id = e1; a.reason = "withdraw after closing"; })) : "";
  check("PROBE-E an approval that let a PO be closed cannot be withdrawn afterwards (server refuses); its record is intact", /can no longer be withdrawn/.test(rep) && q(`select status||'|'||owner_note from moq_exceptions where id=${e1}`) === "approved|OWNER NOTE ONE", H.errOf(rep));
  await b.close();
  process.exit(summary("stage6-probes-results.json") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

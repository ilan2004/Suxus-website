/**
 * Release decision 1 — free-text fields (notes, reasons, evidence, the owner's words) must not reach users WITHOUT the "prices" permission:
 * not in a page, not in the page data (RSC) payload, not in a linked panel. Sentinel text is put into EVERY such field; staff pages / payloads are fetched raw and searched.
 * The owner and a partner are the positive controls (they do receive the fields), so the check can see them.
 */
const { chromium } = require("playwright");
const { DB, E, q, check, summary, login } = require("../lib");
const H = require("./procurement-helpers");
const { execSync } = require("node:child_process");
const bcrypt = require("bcryptjs");
const S = "ZZTXT-";
const sh = (sql) => execSync(`psql "${DB}" -At -v ON_ERROR_STOP=1`, { input: sql, stdio: ["pipe", "pipe", "pipe"] }).toString().trim();

(async () => {
  const AM = q("select id from suppliers where code='AMCOR-MANJERI'");
  q(`delete from procurement_requests where catalogue_item_id in (select id from catalogue_items where record_id like 'TEST8-%'); delete from moq_exceptions; delete from moq_rules where supplier_id=${AM};`);
  q(`update catalogue_items set printed_identifier='X-'||printed_identifier where record_id ~ '^TEST[0-9]*-' and record_id not like 'TEST8-%' and printed_identifier not like 'X-%'`);
  q(`delete from catalogue_items where record_id like 'TEST8-%'; delete from catalogue_versions where source_pdf like '%TEST8%'; delete from bulk_orders where order_no like 'BO-Z%';`);
  q(`insert into bulk_orders (order_no, date, institution) values ('BO-Z1', current_date, 'Z School')`);
  q(`insert into catalogue_versions (supplier_name, source_pdf, version_label, supplier_id, brand_name, catalogue_name, supplier_assignment) values ('Qmax World','QMAX TEST8.pdf','Original',${AM},'Qmax World','Corporate Culture','assigned')`);
  const qm = q("select id from catalogue_versions where source_pdf='QMAX TEST8.pdf'");
  q(`insert into catalogue_items (record_id, version_id, source_page, collection_name, printed_identifier, identifier_type) values ('TEST8-1',${qm},12,'CHEMISTRY','001','confirmed_fabric_code'),('TEST8-2',${qm},12,'CHEMISTRY','002','confirmed_fabric_code'),('TEST8-3',${qm},12,'CHEMISTRY','003','confirmed_fabric_code'),('TEST8-4',${qm},14,'SPARK','001','confirmed_fabric_code')`);
  q(`insert into moq_rules (supplier_id, scope, catalogue_version_id, quality, basis, min_metres, note, created_by) values (${AM},'quality',${qm},'CHEMISTRY','per_quality',50,'${S}rule-note','test')`);
  q(`insert into moq_rules (supplier_id, scope, catalogue_version_id, quality, basis, no_moq_required, no_moq_confirmed_by, no_moq_confirmed_via, no_moq_confirmed_on, no_moq_evidence, note, created_by) values (${AM},'quality',${qm},'SPARK','per_quality',true,'Rajesh','WhatsApp',current_date,'${S}no-moq-evidence our rate 387','${S}rule-note-2','test')`);
  const bo = q("select id from bulk_orders where order_no='BO-Z1'");
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 } }); const p = await ctx.newPage(); p.on("dialog", (d) => d.accept());
  await login(p);
  const z1 = await H.ask(p, `/procurement/new?bo=${bo}`, "001", "CHEMISTRY", 40), z2 = await H.ask(p, `/procurement/new?bo=${bo}`, "002", "CHEMISTRY", 40), z3 = await H.ask(p, `/procurement/new?bo=${bo}`, "003", "CHEMISTRY", 5);
  for (const id of [z1, z2]) { await H.answer(p, id, "available"); await H.approve(p, id, 150, 40); }
  const PO = await H.together(p, [z1]);
  // the cancelled request, cancelled through the app with a sentinel reason (and its approval is withdrawn)
  await p.goto(`${E}/procurement/${z3}`); await p.waitForSelector("[data-testid=cancel-reason]"); await p.fill("[data-testid=cancel-reason]", `${S}cancel-reason-request`); await p.click("[data-testid=cancel]"); await p.waitForTimeout(1700);
  // a request of an individual order (for the linked panel on the order page)
  const so = q("select id from orders order by id desc limit 1");
  const o1 = await H.ask(p, `/procurement/new?order=${so}`, "003", "CHEMISTRY", 2);
  // sentinel text in every free-text field
  sh(`update procurement_requests set note='${S}request-note', customer_approval_note='${S}approval-note' where id in (${z1},${z2},${o1});
      update procurement_responses set note='${S}answer-note' where id in (select max(id) from procurement_responses group by request_id);
      insert into procurement_approvals (request_id, version, event, metres, reason, by) values (${z2}, 9, 'invalidated', 1, '${S}approval-reason', 'probe');
      update procurement_pos set note='${S}po-note', cancelled_reason='${S}po-cancel-reason', receipt_note='${S}receipt-note', receipt_confirmed_by='x' where id=${PO};
      insert into procurement_receipts (po_id, po_line_id, metres, note, recorded_by) select ${PO}, id, 1, '${S}receipt-line-note', 'x' from procurement_po_lines where po_id=${PO} limit 1;
      insert into procurement_po_line_changes (po_line_id, old_metres, new_metres, reason, supplier_via) select id, metres+1, metres, '${S}po-line-change', 'Phone' from procurement_po_lines where po_id=${PO} limit 1;
      insert into moq_exceptions (group_key, bulk_order_id, supplier_id, unit_key, unit_label, moq_metres, agreed_metres, status, supplier_agreed_by, supplier_agreed_via, supplier_agreed_on, supplier_evidence, reason, owner_note, after_po, customer_reapproved)
        select group_key, bulk_order_id, supplier_id, 'g='||group_key||'|s='||supplier_id||'|per_quality|v'||catalogue_version_id||'|q='||lower(trim(quality)), 'CHEMISTRY (all shades)', 50, 40, 'agreement_recorded', 'R', 'Phone', current_date, '${S}exception-evidence', '${S}exception-reason', '${S}exception-owner-note', false, false from procurement_requests where id=${z2};`);
  const FIELDS = ["request-note", "approval-note", "cancel-reason-request", "answer-note", "approval-reason", "po-note", "po-cancel-reason", "receipt-note", "receipt-line-note", "po-line-change", "exception-evidence", "exception-reason", "exception-owner-note", "rule-note", "rule-note-2", "no-moq-evidence"];
  const urls = [`/procurement/${z1}`, `/procurement/${z2}`, `/procurement/${z3}`, `/procurement/${o1}`, "/procurement?stage=all", "/procurement/pos", `/procurement/pos/${PO}`, `/orders/${so}`, `/bulk/${bo}`, "/procurement/moq", `/procurement?stage=all&q=${S}`];
  const grab = async (c) => { const out = []; for (const u of urls) for (const h of [{}, { RSC: "1" }]) { const r = await c.request.get(E + u, { headers: h }); out.push([u + (h.RSC ? " (RSC)" : ""), r.status(), await r.text()]); } return out; };
  // three fields are stored but never sent to ANY browser (not even the owner's): the PO note (no longer printed or shown), the per-delivery receipt note, the exception's own "reason" — the app does not render them
  const NEVER_SENT = ["po-note", "receipt-line-note", "exception-reason"], OWNER_SEES = FIELDS.filter((f) => !NEVER_SENT.includes(f));
  const found = (res, list = FIELDS) => list.filter((f) => res.some(([, , t]) => t.includes(S + f)));
  const where = (res) => res.filter(([, , t]) => t.includes(S)).map(([u]) => u);

  const owner = await grab(ctx);
  const ownerFound = found(owner);
  check(`S7-01 positive control: the OWNER receives the free-text fields that the screens show (${ownerFound.length} of ${OWNER_SEES.length}); ${NEVER_SENT.length} more (PO note, delivery note, exception reason) are never sent to any browser`, ownerFound.length === OWNER_SEES.length && NEVER_SENT.every((f) => !ownerFound.includes(f)), OWNER_SEES.filter((f) => !ownerFound.includes(f)).join(", "));

  const mujeeb = q("select access||'|'||coalesce(pin_hash,'') from staff where name='Mujeeb'");
  const asRole = async (role) => { q(`update staff set access='${role}', pin_hash='${bcrypt.hashSync("135790", 10)}', failed_pins=0, locked_until=null, session_version=session_version+1 where name='Mujeeb'`); const c = await b.newContext({ viewport: { width: 1400, height: 1000 } }); const pg = await c.newPage(); pg.on("dialog", (d) => d.accept()); await login(pg, E, "Mujeeb", "135790"); return [c, pg]; };
  const [pc, ppg] = await asRole("partner");
  const partner = await grab(pc);
  check("S7-02 positive control: a PARTNER (prices permission) receives them too", found(partner).length === OWNER_SEES.length, OWNER_SEES.filter((f) => !found(partner).includes(f)).join(", "));
  await pc.close();

  const [sc, spg] = await asRole("staff");
  const staff = await grab(sc);
  check("S7-03 STAFF: every page answers normally (200)", staff.every(([, st]) => st === 200), staff.filter(([, st]) => st !== 200).map(([u, st]) => `${u} ${st}`).join(", "));
  check(`S7-04 STAFF: NONE of the ${FIELDS.length} sentinel texts appears in any page or any page-data (RSC) payload — request notes, answer notes, approval notes / reasons, cancellation reasons, PO-line-change reasons, receipt notes, MOQ exception evidence / reasons / owner notes, rule notes and no-MOQ evidence`, found(staff).length === 0, `${found(staff).join(", ")} in ${where(staff).join(", ")}`);
  for (const f of FIELDS) check(`S7-05 STAFF does not receive: ${f}`, !staff.some(([, , t]) => t.includes(S + f)));
  // the exception box is still shown to staff (status / metres), only the words are gone
  const exBox = staff.find(([u]) => u === `/procurement/${z2}`)[2];
  check("S7-06 staff still see the operational facts (exception status, flags, metres) — only the free text is removed", /exception-box/.test(exBox) && /notes-hidden/.test(exBox) && /Supplier agreement recorded/.test(exBox));
  // the search box must not become a side channel: searching staff pages for the sentinel finds nothing
  const sr = await sc.request.get(E + `/procurement?stage=all&q=${S}request-note`); const srt = await sr.text();
  check("S7-07 searching the requests list for a note's text finds nothing for staff (no side channel: no request card is returned)", !/data-testid="request-card"/.test(srt));
  // a staff member's own note (made through the form) is stored but not echoed back
  await spg.goto(`${E}/procurement/new?bo=${bo}`); await spg.waitForSelector("[data-testid=metres]");
  check("S7-08 the new-request note box tells staff that only owner / partners read notes (UI warning, in addition to the server rule)", /only the owner \/ partners can read notes/.test(await spg.locator("textarea").first().getAttribute("placeholder")));
  await sc.close();
  const [acc, ph] = mujeeb.split("|"); q(`update staff set access='${acc}', pin_hash=${ph ? `'${ph}'` : "null"}, session_version=session_version+1 where name='Mujeeb'`);
  void DB;
  await b.close();
  process.exit(summary("stage7-results.json") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

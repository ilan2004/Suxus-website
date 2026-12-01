/**
 * P3 Stage 4 — approval snapshots, supplier availability changes, cancellation / receiving permissions, controlled PO print, rate-free payloads, concurrency.
 * Real browser + database. Sections: A approvals · B availability changes · C MOQ at risk · D cancellation permissions · E receiving · F PO print ·
 * G rates absent from unauthorised payloads · H concurrency.
 * Needs a production build on a LOCAL test copy migrated to 0043 (see tests/README.md). Server-enforcement checks REPLAY a captured server-action request as another user.
 */
const { chromium } = require("playwright");
const { DB, E, q, check, summary, login, toast } = require("../lib");
const { execSync } = require("node:child_process");
const bcrypt = require("bcryptjs");

const sh = (sql) => { try { execSync(`psql "${DB}" -At -v ON_ERROR_STOP=1`, { input: sql, stdio: ["pipe", "pipe", "pipe"] }); return null; } catch (e) { return String(e.stderr); } };
const SUP = "387.37", SELL1 = "641.41", SELL2 = "733.77"; // sentinel rates: must never appear for staff
const row = (id, cols) => q(`select ${cols} from procurement_requests where id=${id}`);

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
async function answer(p, id, kind, mtr = 500, rate = SUP) {
  await p.goto(`${E}/procurement/${id}`);
  await p.waitForSelector("[data-testid=answer-box]");
  await p.click(`[data-testid=ans-${kind}]`);
  if (kind !== "not_available" && kind !== "pending") { await p.fill("[data-testid=ans-mtr]", String(mtr)); if (await p.locator("[data-testid=ans-rate]").count()) await p.fill("[data-testid=ans-rate]", String(rate)); await p.fill("[data-testid=ans-lead]", "2"); }
  await p.click("[data-testid=save-answer]");
  await p.waitForTimeout(1600);
  return await toast(p);
}
async function approve(p, id, sell = SELL1, metres = null) {
  await p.goto(`${E}/procurement/${id}`);
  await p.waitForSelector("[data-testid=customer-box]");
  await p.fill("[data-testid=sell-rate]", String(sell));
  if (metres != null) await p.fill("[data-testid=approve-metres]", String(metres));
  await p.click("[data-testid=cust-approve]");
  await p.waitForTimeout(1600);
  return await toast(p);
}
async function together(p, ids, instr = []) {
  await p.goto(E + "/procurement?stage=approved");
  await p.waitForSelector("[data-testid=order-together]");
  for (const id of ids) await p.locator(`[data-testid=tick-${q(`select req_no from procurement_requests where id=${id}`)}]`).check();
  for (const i of instr) await p.check(`[data-testid=ins-${i}]`);
  await p.click("[data-testid=together-place]");
  await p.waitForTimeout(2200);
  return /\/procurement\/pos\/(\d+)/.test(p.url()) ? Number(p.url().match(/pos\/(\d+)/)[1]) : null;
}
async function capture(page, click) {
  let got = null;
  const h = (rq) => { if (rq.method() === "POST" && rq.headers()["next-action"]) got = { url: rq.url(), id: rq.headers()["next-action"], ct: rq.headers()["content-type"], body: rq.postData() }; };
  page.on("request", h); await click(); await page.waitForTimeout(1900); page.off("request", h);
  return got;
}
const replay = async (ctx, cap, body = cap.body) => (await (await ctx.request.post(cap.url, { headers: { "next-action": cap.id, "content-type": cap.ct || "text/plain;charset=UTF-8", accept: "text/x-component" }, data: body })).text());
const withBody = (cap, fn) => { const a = JSON.parse(cap.body); fn(a[0]); return JSON.stringify(a); };
const okOf = (t) => /"ok":true/.test(t);
const errOf = (t) => (t.match(/"error":"([^"]*)"/) || [])[1] || "";

(async () => {
  const AM = q("select id from suppliers where code='AMCOR-MANJERI'");
  const base = q("select (select count(*) from fabrics)||'/'||(select count(*) from sales)||'/'||(select count(*) from purchases)||'/'||(select coalesce(sum(purchase_mtr),0) from fabrics)||'/'||(select count(*) from fabric_stock_moves)");

  /* ── fixtures (test database only) ── */
  q(`delete from procurement_requests where catalogue_item_id in (select id from catalogue_items where record_id like 'TEST4-%'); delete from moq_exceptions; delete from moq_rules where supplier_id=${AM};`);
  q(`update catalogue_items set printed_identifier='X-'||printed_identifier where (record_id like 'TEST-%' or record_id like 'TEST3-%') and printed_identifier not like 'X-%'`);
  q(`delete from catalogue_items where record_id like 'TEST4-%'; delete from catalogue_versions where source_pdf like '%TEST4%'; delete from bulk_orders where order_no like 'BO-V%';`);
  q(`insert into bulk_orders (order_no, date, institution) values ('BO-V1', current_date, 'Holy Cross School'), ('BO-V2', current_date, 'St. Mary''s School'), ('BO-V3', current_date, 'Green Valley School'), ('BO-V4', current_date, 'Sunrise School')`);
  q(`insert into catalogue_versions (supplier_name, source_pdf, version_label, supplier_id, brand_name, catalogue_name, supplier_assignment) values ('Qmax World','QMAX TEST4.pdf','Original',${AM},'Qmax World','Corporate Culture','assigned')`);
  const qm = q("select id from catalogue_versions where source_pdf='QMAX TEST4.pdf'");
  q(`insert into catalogue_items (record_id, version_id, source_page, collection_name, printed_identifier, identifier_type) values ('TEST4-1',${qm},12,'CHEMISTRY','001','confirmed_fabric_code'),('TEST4-2',${qm},12,'CHEMISTRY','002','confirmed_fabric_code'),('TEST4-3',${qm},12,'CHEMISTRY','003','confirmed_fabric_code')`);
  q(`insert into moq_rules (supplier_id, scope, catalogue_version_id, quality, basis, min_metres, created_by) values (${AM},'quality',${qm},'CHEMISTRY','per_quality',50,'test')`);
  const [bo1, bo2, bo3, bo4] = ["BO-V1", "BO-V2", "BO-V3", "BO-V4"].map((n) => q(`select id from bulk_orders where order_no='${n}'`));
  const poFirst = Number(q("select coalesce(max(id),0)+1 from procurement_pos"));
  check("S4-00 migration 0043: snapshot / flag / receipt columns, 3 history tables and the guard triggers exist", q("select count(*) from information_schema.columns where (table_name='procurement_requests' and column_name in ('approved_metres','approved_rate','approval_version','supply_flag','row_version')) or (table_name='procurement_pos' and column_name in ('instruction_codes','receipt_confirmed_by','row_version')) or (table_name='procurement_po_lines' and column_name='received_metres')") === "9" && q("select count(*) from information_schema.tables where table_name in ('procurement_approvals','procurement_receipts','procurement_po_line_changes')") === "3" && q("select count(*) from pg_trigger where tgname in ('procurement_guard_approval_trg','procurement_guard_po_line_trg','procurement_po_version_trg','procurement_approvals_append_only','procurement_receipts_append_only','procurement_po_line_changes_append_only')") === "6");

  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 } });
  const p = await ctx.newPage();
  const dialogs = []; p.on("dialog", (d) => { dialogs.push(d.message()); d.accept(); });
  await login(p);
  const mujeeb = q("select access||'|'||coalesce(pin_hash,'') from staff where name='Mujeeb'");
  q(`update staff set access='staff', pin_hash='${bcrypt.hashSync("135790", 10)}', failed_pins=0, locked_until=null, session_version=session_version+1 where name='Mujeeb'`);
  const sctx = await b.newContext({ viewport: { width: 1400, height: 1000 } });
  const sp = await sctx.newPage(); sp.on("dialog", (d) => d.accept());
  await login(sp, E, "Mujeeb", "135790");

  /* ── A. customer approval snapshot ── */
  const a1 = await ask(p, `/procurement/new?bo=${bo1}`, "001", "CHEMISTRY", 80);
  await answer(p, a1, "available", 500);
  await approve(p, a1, SELL1, 60);
  check("S4-01 approval stores the EXACT approved metres (60 of the 80 asked) and selling rate, version 1", row(a1, "approved_metres||'|'||approved_rate||'|'||approval_version") === `60.00|${SELL1}|1`, row(a1, "approved_metres||'|'||approved_rate||'|'||approval_version"));
  await approve(p, a1, SELL2, 60);
  check("S4-02 approving again at a DIFFERENT rate is a NEW approval (v2); the first approval is kept and marked invalidated", q(`select string_agg(event||v, ',' order by id) from (select id, event, version::text v from procurement_approvals where request_id=${a1}) x`) === "approved1,invalidated1,approved2" && row(a1, "approved_rate||'|'||approval_version") === `${SELL2}|2`, q(`select string_agg(event||version, ',' order by id) from procurement_approvals where request_id=${a1}`));
  check("S4-03 the history keeps the OLD rate and quantity (not overwritten)", q(`select count(*) from procurement_approvals where request_id=${a1} and selling_rate=${SELL1} and metres=60`) === "2");
  const e1 = sh(`update procurement_requests set metres=70 where id=${a1}`), e2 = sh(`update procurement_requests set selling_rate=999 where id=${a1}`), e3 = sh(`update procurement_requests set approved_metres=75 where id=${a1}`);
  check("S4-04 DATABASE: changing the metres, the selling rate or the approved metres of an approved request WITHOUT a new approval is refused", [e1, e2, e3].every((e) => e && /invalidated and given again/.test(e)), [e1, e2, e3].map((e) => (e || "ok").split("\n")[0]).join(" | "));
  const e4 = sh(`update procurement_approvals set metres=1 where request_id=${a1}`), e5 = sh(`delete from procurement_approvals where request_id=${a1}`);
  check("S4-05 DATABASE: the approval history cannot be edited or deleted", !!e4 && !!e5 && /append-only/.test(e4 + e5));
  await p.goto(`${E}/procurement/${a1}`); await p.waitForSelector("[data-testid=metres-box]");
  await p.fill("[data-testid=new-metres]", "70"); await p.fill("[data-testid=metres-reason]", "school revised the order");
  await p.click("[data-testid=change-metres]"); await p.waitForTimeout(1700);
  check("S4-06 changing the metres of an approved request INVALIDATES the approval (kept in history with the reason) — it is not silently reused", row(a1, "metres||'|'||coalesce(customer_approved_at::text,'none')||'|'||coalesce(approved_metres::text,'none')") === "70.00|none|none" && Number(q(`select count(*) from procurement_approvals where request_id=${a1} and event='invalidated' and reason like 'metres changed 80 → 70%'`)) === 1);
  await p.goto(`${E}/procurement/${a1}`); await p.waitForSelector("[data-testid=approval-history]");
  check("S4-07 the request page shows the approval history (approved / invalidated rows)", (await p.locator("[data-testid=approval-row]").count()) >= 4 && (await p.locator("[data-testid=approval-row][data-event=invalidated]").count()) >= 2);
  await approve(p, a1, SELL2, 60);
  check("S4-08 approved again → a NEW version (v3) with the new snapshot", row(a1, "approved_metres||'|'||approved_rate||'|'||approval_version") === `60.00|${SELL2}|3`);
  await sp.goto(`${E}/procurement/${a1}`); await sp.waitForSelector("[data-testid=metres-box]");
  await sp.fill("[data-testid=new-metres]", "65"); await sp.fill("[data-testid=metres-reason]", "staff trying to change it");
  await sp.click("[data-testid=change-metres]"); await sp.waitForTimeout(1700);
  check("S4-09 STAFF cannot change the metres of a customer-approved request (server refuses)", /only the owner or a partner/i.test(await toast(sp)) && row(a1, "metres") === "70.00", await toast(sp));

  /* ── B. supplier availability changes ── */
  const a2 = await ask(p, `/procurement/new?bo=${bo1}`, "002", "CHEMISTRY", 60);
  await answer(p, a2, "available", 500); await approve(p, a2, SELL1, 60);
  const tPart = await answer(p, a2, "partial", 40);
  check("S4-10 supplier now confirms only 40 m (customer had approved 60): the approval is WITHDRAWN automatically", row(a2, "coalesce(customer_approved_at::text,'none')||'|'||coalesce(approved_metres::text,'none')") === "none|none" && Number(q(`select count(*) from procurement_approvals where request_id=${a2} and event='invalidated' and reason like 'automatic:%only 40 m%'`)) === 1);
  check("S4-11 the previous supplier answer is PRESERVED in the history; the new answer carries the impact note", Number(q(`select count(*) from procurement_responses where request_id=${a2}`)) === 2 && Number(q(`select count(*) from procurement_responses where request_id=${a2} and impact_note like '%approval withdrawn automatically%'`)) === 1);
  await p.goto(`${E}/procurement/${a2}`); await p.waitForSelector("[data-testid=answers]");
  check("S4-12 the request page flags the impact in the answers history", /approval withdrawn automatically/i.test(await p.locator("[data-testid=answer-impact]").first().innerText()));
  const t50 = await approve(p, a2, SELL1, 50);
  check("S4-13 the customer cannot approve more than the supplier's LATEST confirmation (50 > 40 refused)", /at most 40/.test(t50) && row(a2, "customer_approved_at is null") === "t", t50);
  await approve(p, a2, SELL1, 40);
  check("S4-14 approved at 40 m", row(a2, "approved_metres") === "40.00");
  const PO1 = await together(p, [a1, a2], ["same_batch"]);
  check("S4-15 one PO for both lines (60 + 40 m, same group); instruction code recorded, no free text", !!PO1 && q(`select instruction_codes::text from procurement_pos where id=${PO1}`) === "{same_batch}" && q(`select string_agg(metres::text, ',' order by id) from procurement_po_lines where po_id=${PO1}`) === "60.00,40.00", String(PO1));
  const tCut = await answer(p, a2, "partial", 20);
  check("S4-16 supplier cuts a2 to 20 m AFTER the PO: the answer is recorded (latest confirmed availability = 20 m)", row(a2, "status||'|'||available_mtr") === "partial|20.00" && !/error|cannot|already/i.test(tCut), `${row(a2, "status||'|'||available_mtr")} ${tCut}`);
  check("S4-17 PO line stays 40 m; request flagged 'shortfall_on_po' (20 m short)", q(`select metres from procurement_po_lines where po_id=${PO1} and request_id=${a2}`) === "40.00" && row(a2, "supply_flag||'|'||supply_flag_mtr") === "shortfall_on_po|20.00", row(a2, "supply_flag||'|'||supply_flag_mtr"));
  check("S4-18 the previous answers are kept (3 answers); the impact is written on the new one", Number(q(`select count(*) from procurement_responses where request_id=${a2}`)) === 3 && /Shortfall on the purchase order/.test(q(`select impact_note from procurement_responses where request_id=${a2} order by id desc limit 1`)));
  await p.goto(`${E}/procurement/${a2}`); await p.waitForSelector("[data-testid=supply-flag]");
  check("S4-19 the request page shows a clear shortfall warning", /shortfall/i.test(await p.locator("[data-testid=supply-flag]").innerText()));
  await p.goto(`${E}/procurement`); await p.waitForSelector("[data-testid=flag-banner]");
  check("S4-20 the Supplier orders list shows 'need attention' and the card carries the flag", (await p.locator("[data-testid=flag-banner]").count()) === 1);
  await p.goto(`${E}/procurement/pos/${PO1}`); await p.waitForSelector("[data-testid=po-flags]");
  check("S4-21 the purchase order page flags the affected line", /20|short|only/i.test(await p.locator("[data-testid=po-flag][data-flag=shortfall_on_po]").first().innerText()));
  // amend: needs ≤ latest availability, supplier re-confirmation + customer re-approval + reason
  const lineA2 = q(`select id from procurement_po_lines where po_id=${PO1} and request_id=${a2}`);
  await p.fill(`[data-testid=amend-m-${lineA2}]`, "30"); await p.fill(`[data-testid=amend-why-${lineA2}]`, "supplier stock sold");
  check("S4-22 'Reduce the order' stays disabled until the supplier re-confirmed + the customer re-approved is ticked", await p.locator(`[data-testid=amend-go-${lineA2}]`).isDisabled());
  await p.check(`[data-testid=amend-ok-${lineA2}]`); await p.click(`[data-testid=amend-go-${lineA2}]`); await p.waitForTimeout(1700);
  check("S4-23 an ordered quantity above the supplier's LATEST confirmation (30 > 20) is refused", /latest confirmation/i.test(await toast(p)) && q(`select metres from procurement_po_lines where id=${lineA2}`) === "40.00", await toast(p));
  const amendCap = await capture(p, async () => { await p.fill(`[data-testid=amend-m-${lineA2}]`, "20"); await p.click(`[data-testid=amend-go-${lineA2}]`); });
  check("S4-24 reduced to 20 m: line, PO total, approval snapshot (new version) and the change history are updated", q(`select metres from procurement_po_lines where id=${lineA2}`) === "20.00" && row(a2, "approved_metres||'|'||approval_version") === "20.00|3" && q(`select old_metres||'>'||new_metres||'|'||supplier_via from procurement_po_line_changes where po_line_id=${lineA2}`) === "40.00>20.00|WhatsApp", q(`select old_metres||'>'||new_metres from procurement_po_line_changes where po_line_id=${lineA2}`));
  check("S4-25 the shortfall flag is cleared; the old approval stays in the history", row(a2, "coalesce(supply_flag,'none')") === "none" && Number(q(`select count(*) from procurement_approvals where request_id=${a2} and event='invalidated' and reason like 'ordered quantity reduced%'`)) === 1);
  const d1 = sh(`update procurement_po_lines set metres=30 where id=${lineA2}`), d2 = sh(`insert into procurement_po_lines (po_id, request_id, fabric_code, metres, rate, amount) values (${PO1}, ${a2}, '002', 25, 1, 25)`);
  check("S4-26 DATABASE: an ordered quantity can only go down, and no PO line can exceed the customer approval / the supplier's latest confirmation", /only be reduced/.test(d1 || "") && /cannot be for more/.test(d2 || ""), `${(d1 || "ok").split("\n")[0]} | ${(d2 || "ok").split("\n")[0]}`);
  const stAmend = await replay(sctx, amendCap, withBody(amendCap, (a) => { a.metres = 10; }));
  check("S4-27 SERVER: STAFF replaying the amend is refused", /Only the owner or a partner can change an ordered quantity/.test(stAmend) && q(`select metres from procurement_po_lines where id=${lineA2}`) === "20.00");

  /* ── C. MOQ at risk after supplier changes (BO-V2: 40 + 40, MOQ 50) ── */
  const b1 = await ask(p, `/procurement/new?bo=${bo2}`, "001", "CHEMISTRY", 40), b2 = await ask(p, `/procurement/new?bo=${bo2}`, "002", "CHEMISTRY", 40);
  for (const id of [b1, b2]) { await answer(p, id, "available", 500); await approve(p, id, SELL1, 40); }
  const PO2 = await together(p, [b1]);
  check("S4-28 BO-V2: 40 m on a PO is allowed because the group total (40 + 40) meets the 50 m MOQ", !!PO2);
  await answer(p, b2, "partial", 5);
  check("S4-29 supplier then cuts the OTHER 40 m to 5: its approval is withdrawn → the group falls below MOQ → the ordered line is flagged 'MOQ at risk'", row(b2, "customer_approved_at is null") === "t" && row(b1, "supply_flag") === "moq_at_risk", row(b1, "supply_flag"));

  await p.goto(`${E}/procurement/pos/${PO2}`); await p.waitForSelector("[data-testid=po-cancel]");
  await p.fill("[data-testid=po-cancel-reason]", "x");
  check("S4-29b 'Cancel PO' stays disabled for a reason shorter than 5 characters", await p.locator("[data-testid=po-cancel]").isDisabled());
  await p.fill("[data-testid=po-cancel-reason]", "test: supplier cannot supply");
  const cancelPoCap = await capture(p, () => p.click("[data-testid=po-cancel]"));
  check("S4-29c the owner cancels a purchase order with a reason: cancelled_by / at recorded, its request is released", q(`select status||'|'||cancelled_by||'|'||(cancelled_at is not null) from procurement_pos where id=${PO2}`) === "cancelled|Sahim KT|true" && row(b1, "po_id is null") === "t");

  /* ── D. cancellation permissions and reasons ── */
  const x1 = await ask(p, `/procurement/new?bo=${bo4}`, "001", "CHEMISTRY", 30), x2 = await ask(p, `/procurement/new?bo=${bo4}`, "002", "CHEMISTRY", 30), x3 = await ask(p, `/procurement/new?bo=${bo4}`, "003", "CHEMISTRY", 30);
  for (const id of [x1, x2]) { await answer(p, id, "available", 500); await approve(p, id, SELL1, 30); }
  await p.goto(`${E}/procurement/${x1}`); await p.waitForSelector("[data-testid=cancel-reason]");
  await p.fill("[data-testid=cancel-reason]", "no");
  check("S4-30 'Cancel request' stays disabled for a reason shorter than 5 characters", await p.locator("[data-testid=cancel]").isDisabled());
  await p.fill("[data-testid=cancel-reason]", "customer chose another fabric");
  const cCap = await capture(p, () => p.click("[data-testid=cancel]"));
  check("S4-31 the OWNER cancels a customer-approved request with a reason: cancelled_by / at recorded, the approval is withdrawn into the history", row(x1, "status||'|'||cancelled_by||'|'||(cancelled_at is not null)||'|'||coalesce(approved_metres::text,'none')") === "cancelled|Sahim KT|true|none" && Number(q(`select count(*) from procurement_approvals where request_id=${x1} and event='withdrawn' and reason like 'request cancelled:%'`)) === 1);
  const stC = await replay(sctx, cCap, withBody(cCap, (a) => { a.id = x2; }));
  check("S4-32 SERVER: STAFF cannot cancel a customer-approved request (replayed)", /only the owner or a partner can cancel it/.test(stC) && row(x2, "status") === "available", errOf(stC));
  const shortC = await replay(ctx, cCap, withBody(cCap, (a) => { a.id = x2; a.reason = "no"; }));
  check("S4-33 SERVER: a cancellation reason shorter than 5 characters is refused for everyone", /at least 5 characters/.test(shortC) && row(x2, "status") === "available", errOf(shortC));
  await sp.goto(`${E}/procurement/${x2}`); await sp.waitForSelector("[data-testid=cancel-reason]"); await sp.fill("[data-testid=cancel-reason]", "trying as staff");
  check("S4-34 staff see the approved request's Cancel button disabled with the explanation", await sp.locator("[data-testid=cancel]").isDisabled() && (await sp.locator("[data-testid=cancel-note]").count()) === 1);
  await sp.goto(`${E}/procurement/${x3}`); await sp.waitForSelector("[data-testid=cancel-reason]"); await sp.fill("[data-testid=cancel-reason]", "asked by mistake"); await sp.click("[data-testid=cancel]"); await sp.waitForTimeout(1700);
  check("S4-35 STAFF can cancel a request nobody has approved (with a reason)", row(x3, "status||'|'||cancelled_by") === "cancelled|Mujeeb" || row(x3, "status") === "cancelled", row(x3, "status||'|'||coalesce(cancelled_by,'')"));
  const poCancelStaff = await replay(sctx, cancelPoCap, JSON.stringify([{ id: PO1, reason: "staff cancel attempt" }]));
  check("S4-36 SERVER: a purchase order cancellation by STAFF is refused", /Only the owner or a partner can cancel a purchase order/.test(poCancelStaff) && q(`select status from procurement_pos where id=${PO1}`) === "placed", errOf(poCancelStaff));

  /* ── E. receiving: staff record, owner / partner confirm ── */
  await sp.goto(`${E}/procurement/pos/${PO1}`); await sp.waitForSelector("[data-testid=receipt-box]");
  check("S4-37 staff see the 'What arrived' box but NOT the confirm / cancel / amend boxes", (await sp.locator("[data-testid=confirm-box]").count()) === 0 && (await sp.locator("[data-testid=amend-box]").count()) === 0 && (await sp.locator("[data-testid=po-cancel]").count()) === 0);
  const l1 = q(`select id from procurement_po_lines where po_id=${PO1} and request_id=${a1}`);
  await sp.fill(`[data-testid=got-${l1}]`, "30"); await sp.click("[data-testid=record-receipt]"); await sp.waitForTimeout(1700);
  check("S4-38 staff record 30 m of the 60 m line: receipt kept (who / when); the PO is still 'placed', no request is 'received' yet", q(`select count(*) from procurement_receipts where po_line_id=${l1} and recorded_by=(select coalesce(nullif(display_name,''),name) from staff where name='Mujeeb') and metres=30`) === "1" && q(`select status from procurement_pos where id=${PO1}`) === "placed" && q(`select count(*) from procurement_requests where po_id=${PO1} and received_at is not null`) === "0" && q(`select received_metres from procurement_po_lines where id=${l1}`) === "30.00");
  await p.goto(`${E}/procurement/pos/${PO1}`); await p.waitForSelector("[data-testid=confirm-box]");
  const confCap = await capture(p, () => p.click("[data-testid=po-receive]"));
  check("S4-39 the owner cannot confirm while a line has nothing recorded (a2: 20 m ordered, 0 recorded)", /Nothing is recorded as received/.test(await toast(p)) && q(`select status from procurement_pos where id=${PO1}`) === "placed", await toast(p));
  await sp.goto(`${E}/procurement/pos/${PO1}`); await sp.waitForSelector("[data-testid=receipt-box]");
  const l2 = q(`select id from procurement_po_lines where po_id=${PO1} and request_id=${a2}`);
  await sp.fill(`[data-testid=got-${l2}]`, "20"); await sp.fill(`[data-testid=got-${l1}]`, "20"); await sp.click("[data-testid=record-receipt]"); await sp.waitForTimeout(1700);
  await p.goto(`${E}/procurement/pos/${PO1}`); await p.waitForSelector("[data-testid=confirm-box]"); await p.click("[data-testid=po-receive]"); await p.waitForTimeout(1700);
  check("S4-40 a different quantity (a1: 50 of 60 m arrived) cannot be confirmed without a reason", /differs from the order/.test(await toast(p)) && q(`select status from procurement_pos where id=${PO1}`) === "placed", await toast(p));
  const stConf = await replay(sctx, confCap, withBody(confCap, (a) => { a.reason = "staff confirming 50 of 60"; }));
  check("S4-41 SERVER: STAFF cannot confirm the receipt (replayed)", /Only the owner or a partner can confirm the receipt/.test(stConf) && q(`select status from procurement_pos where id=${PO1}`) === "placed", errOf(stConf));
  await p.fill("[data-testid=confirm-reason]", "supplier short-supplied 10 m of the first shade"); await p.click("[data-testid=po-receive]"); await p.waitForTimeout(1900);
  check("S4-42 the OWNER confirms with the reason: PO 'received', confirmed by / at / note recorded, the requests become 'received'", q(`select status||'|'||receipt_confirmed_by||'|'||(receipt_note is not null) from procurement_pos where id=${PO1}`) === "received|Sahim KT|true" && q(`select count(*) from procurement_requests where po_id=${PO1} and received_at is not null`) === "2");
  check("S4-43 the receipts history shows who recorded what (3 recordings)", Number(q(`select count(*) from procurement_receipts where po_id=${PO1}`)) === 3);
  const e6 = sh(`delete from procurement_receipts where po_id=${PO1}`);
  check("S4-44 DATABASE: receipts cannot be deleted", /append-only/.test(e6 || ""));
  await p.goto(`${E}/procurement/${a1}`);
  check("S4-45 a request that is received cannot be answered / changed any more", (await p.locator("[data-testid=answer-box]").count()) === 0);

  /* ── F. the supplier PO print: controlled instructions only; no customer / school names; no free text ── */
  q(`update procurement_pos set note='CONFIDENTIAL free text for Holy Cross School' where id=${PO1}`);
  const so = q("select id from orders where customer_id is not null order by id desc limit 1");
  const custName = q(`select c.name from orders o join customers c on c.id=o.customer_id where o.id=${so}`);
  const i1 = await ask(p, `/procurement/new?order=${so}`, "003", "CHEMISTRY", 3);
  await answer(p, i1, "available", 500); await approve(p, i1, SELL1, 3);
  const PO5 = await together(p, [i1], ["confirm_dispatch", "pack_per_shade"]);
  q(`update procurement_pos set note='SECRET free note ${custName}' where id=${PO5}`);
  for (const [po, label] of [[PO1, "PO1 (school Bulk Order)"], [PO5, "PO5 (customer's own order)"]]) {
    await p.goto(`${E}/procurement/pos/${po}`); await p.waitForSelector("[data-testid=po-sheet]");
    await p.emulateMedia({ media: "print" });
    const printed = await p.locator("body").innerText();
    await p.emulateMedia({ media: "screen" });
    const names = [custName, "Holy Cross", "St. Mary", "Green Valley", "Sunrise", "BO-V", "bulk:", "CONFIDENTIAL", "SECRET"];
    check(`S4-46 PRINT of ${label}: no customer / school / group names and NO free-text note`, names.every((n) => !printed.includes(n)) && /AMCOR/.test(printed), names.filter((n) => printed.includes(n)).join(", "));
  }
  await p.goto(`${E}/procurement/pos/${PO5}`); await p.waitForSelector("[data-testid=po-instructions]");
  check("S4-47 the chosen controlled instructions ARE printed (fixed wording)", /confirm the dispatch date/i.test(await p.locator("[data-testid=po-instructions]").innerText()) && /pack and label each shade/i.test(await p.locator("[data-testid=po-instructions]").innerText()));
  const y = await ask(p, `/procurement/new?order=${so}`, "001", "CHEMISTRY", 2); await answer(p, y, "available", 500); await approve(p, y, SELL1, 2);
  await p.goto(`${E}/procurement/${y}`); await p.waitForSelector("[data-testid=place-po]");
  const placeCap = await capture(p, () => p.click("[data-testid=place-po]"));
  check("S4-48 the PO creation has no free-text field (note) in its request", !!placeCap && !/"note"/.test(placeCap.body) && /"requestIds"/.test(placeCap.body), placeCap && placeCap.body.slice(0, 160));
  const y2 = await ask(p, `/procurement/new?order=${so}`, "002", "CHEMISTRY", 2); await answer(p, y2, "available", 500); await approve(p, y2, SELL1, 2);
  const withNote = await replay(ctx, placeCap, withBody(placeCap, (a) => { a.requestIds = [y2]; a.note = "free text from a hacker"; a.versions = undefined; }));
  const poNote = q(`select coalesce(po_id::text,'-') from procurement_requests where id=${y2}`);
  check("S4-49 SERVER: a free-text 'note' sent with the order is ignored (not stored)", poNote !== "-" && q(`select coalesce(note,'none') from procurement_pos where id=${poNote}`) === "none", `${poNote}`);
  const y3 = await ask(p, `/procurement/new?order=${so}`, "003", "CHEMISTRY", 2); await answer(p, y3, "available", 500); await approve(p, y3, SELL1, 2);
  const badIns = await replay(ctx, placeCap, withBody(placeCap, (a) => { a.requestIds = [y3]; a.instructions = ["<b>free text</b>"]; a.versions = undefined; }));
  check("S4-50 SERVER: an instruction that is not on the fixed list is refused", !okOf(badIns) && row(y3, "po_id is null") === "t", errOf(badIns).slice(0, 120));

  /* ── G. rates absent from unauthorised payloads ── */
  const urls = [`/procurement/${a1}`, `/procurement/${a2}`, "/procurement?stage=all", `/procurement/pos`, `/procurement/pos/${PO1}`, `/procurement/pos/${PO5}`, `/orders/${so}`, `/bulk/${bo1}`, `/procurement/pos?code=001`];
  const secrets = [SUP, SELL1, SELL2, "₹387", "₹641", "₹734"];
  const fetchAll = async (c, headers) => { const out = []; for (const u of urls) { const r = await c.request.get(E + u, { headers }); out.push([u, r.status(), await r.text()]); } return out; };
  const leaks = (res) => res.flatMap(([u, st, t]) => secrets.filter((s) => t.includes(s)).map((s) => `${u}:${s}`));
  const staffHtml = await fetchAll(sctx, {}), staffRsc = await fetchAll(sctx, { RSC: "1" }), ownerHtml = await fetchAll(ctx, {});
  check("S4-51 positive control: the OWNER's pages DO contain the sentinel rates (so the check can see them)", leaks(ownerHtml).length >= 3, leaks(ownerHtml).slice(0, 4).join(" "));
  check("S4-52 STAFF: none of the sentinel supplier / selling / approved rates appears in the raw HTML of any procurement page (not merely hidden)", leaks(staffHtml).length === 0 && staffHtml.every(([, st]) => st === 200), leaks(staffHtml).join(" "));
  check("S4-53 STAFF: nor in the RSC (page-data) payloads", leaks(staffRsc).length === 0, leaks(staffRsc).join(" "));
  check("S4-54 STAFF: the procurement pages carry no rate / amount / total KEYS at all (no 'supplierRate', 'sellingRate', 'approvedRate', '\"rate\"', '\"amount\"', '\"total\"')", staffHtml.filter(([u]) => u.startsWith("/procurement")).every(([, , t]) => !/(supplierRate|sellingRate|approvedRate|\\?"rate\\?":|\\?"amount\\?":|\\?"total\\?":)/.test(t)), staffHtml.filter(([u, , t]) => u.startsWith("/procurement") && /(supplierRate|sellingRate|approvedRate|\\?"rate\\?":|\\?"amount\\?":|\\?"total\\?":)/.test(t)).map(([u]) => u).join(" "));

  /* ── H. concurrency ── */
  // H1: two cancellations that are each fine alone but together break MOQ — exactly one may succeed
  const c1 = await ask(p, `/procurement/new?bo=${bo3}`, "001", "CHEMISTRY", 30), c2 = await ask(p, `/procurement/new?bo=${bo3}`, "002", "CHEMISTRY", 30), c3 = await ask(p, `/procurement/new?bo=${bo3}`, "003", "CHEMISTRY", 30);
  for (const id of [c1, c2, c3]) { await answer(p, id, "available", 500); await approve(p, id, SELL1, 30); }
  const PO3 = await together(p, [c1]);
  check("S4-55 BO-V3: 30 m on a PO (group total 90 ≥ 50)", !!PO3);
  const [r2, r3] = await Promise.all([replay(ctx, cCap, withBody(cCap, (a) => { a.id = c2; a.reason = "parallel cancel one"; a.version = undefined; })), replay(ctx, cCap, withBody(cCap, (a) => { a.id = c3; a.reason = "parallel cancel two"; a.version = undefined; }))]);
  check("S4-56 two simultaneous cancellations (each alone leaves 60 m ≥ 50, both would leave 30 m): exactly ONE succeeds, the other is blocked by the MOQ guard", [r2, r3].filter(okOf).length === 1 && [r2, r3].filter((t) => /Blocked/.test(t)).length === 1 && Number(q(`select count(*) from procurement_requests where id in (${c2},${c3}) and status='cancelled'`)) === 1, `${errOf(r2)} | ${errOf(r3)}`);
  // H2: two POs for the same request at the same moment — one PO
  const z = await ask(p, `/procurement/new?bo=${bo4}`, "001", "CHEMISTRY", 40), z2 = await ask(p, `/procurement/new?bo=${bo4}`, "002", "CHEMISTRY", 40);
  for (const id of [z, z2]) { await answer(p, id, "available", 500); await approve(p, id, SELL1, 40); }
  await p.goto(`${E}/procurement/${z}`); await p.waitForSelector("[data-testid=place-po]");
  const posBefore = q("select count(*) from procurement_pos");
  const body = JSON.stringify([{ requestIds: [z, z2], expectedDate: new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10) }]);
  const [p1, p2] = await Promise.all([replay(ctx, placeCap, body), replay(ctx, placeCap, body)]);
  check("S4-57 two simultaneous purchase orders for the same two requests: exactly ONE PO is created", [p1, p2].filter(okOf).length === 1 && Number(q("select count(*) from procurement_pos")) === Number(posBefore) + 1, `${errOf(p1)} | ${errOf(p2)}`);
  // H3: stale screen
  const alive = q(`select id from procurement_requests where id in (${c2},${c3}) and status<>'cancelled' limit 1`);
  await p.goto(`${E}/procurement/${alive}`); await p.waitForSelector("[data-testid=answer-box]");
  q(`update procurement_requests set updated_at=now() where id=${alive}`);
  await p.fill("[data-testid=ans-mtr]", "300"); await p.click("[data-testid=save-answer]"); await p.waitForTimeout(1600);
  check("S4-58 a screen opened BEFORE someone else changed the request cannot overwrite it ('changed by someone else — refresh')", /changed by someone else/i.test(await toast(p)), await toast(p));
  // H4: confirm twice at once
  const PO3rcpt = q(`select id from procurement_po_lines where po_id=${PO3}`);
  await sp.goto(`${E}/procurement/pos/${PO3}`); await sp.waitForSelector("[data-testid=receipt-box]"); await sp.fill(`[data-testid=got-${PO3rcpt}]`, "30"); await sp.click("[data-testid=record-receipt]"); await sp.waitForTimeout(1700);
  const cf = JSON.stringify([{ id: PO3 }]);
  const [f1, f2] = await Promise.all([replay(ctx, confCap, cf), replay(ctx, confCap, cf)]);
  check("S4-59 two simultaneous 'confirm receipt' clicks: exactly ONE confirms, the other is told the order is already received", [f1, f2].filter(okOf).length === 1 && [f1, f2].some((t) => /already|is received/.test(t)) && q(`select status from procurement_pos where id=${PO3}`) === "received", `${errOf(f1)} | ${errOf(f2)}`);
  const cancelDone = await replay(ctx, cancelPoCap, JSON.stringify([{ id: PO3, reason: "cancelling a received PO" }]));
  check("S4-60 a received purchase order cannot be cancelled (and nothing here is added to shop stock)", !okOf(cancelDone) && q("select (select count(*) from fabrics)||'/'||(select count(*) from sales)||'/'||(select count(*) from purchases)||'/'||(select coalesce(sum(purchase_mtr),0) from fabrics)||'/'||(select count(*) from fabric_stock_moves)") === base);
  check("S4-61 no PO of this suite mixes groups or suppliers", q(`select count(*) from (select po_id from procurement_requests where po_id>=${poFirst} group by po_id having count(distinct group_key)>1 or count(distinct supplier_id)>1) x`) === "0");
  check("S4-62 no unexpected dialogs", dialogs.length === 0, dialogs.join(" / "));
  const [acc, ph] = mujeeb.split("|"); q(`update staff set access='${acc}', pin_hash=${ph ? `'${ph}'` : "null"}, session_version=session_version+1 where name='Mujeeb'`);
  await b.close();
  process.exit(summary("stage4-results.json") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

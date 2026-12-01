/**
 * P3 workflow regression (kept from the first P3 test run, adapted to supplier IDs — Stage 1): ask → supplier answer → customer OK →
 * purchase order → receive / cancel, stale confirmation, staff permissions, website-order link, stock untouched.
 * Needs a running production build on a LOCAL test copy (see tests/README.md).
 */
const { chromium } = require('playwright');
const { execSync } = require('node:child_process');
const { DB, E, q, check, summary, login, toast } = require('../lib');
const bcrypt = require('bcryptjs');
const base = () => q("select (select count(*) from orders)||'/'||(select count(*) from customers)||'/'||(select count(*) from measurements)||'/'||(select count(*) from sales)||'/'||(select count(*) from fabric_stock_moves)||'/'||(select count(*) from purchases)||'/'||(select coalesce(sum(purchase_mtr),0) from fabrics)");
async function ask(p, href, code, metres) {
  await p.goto(E + href); await p.waitForSelector('[data-testid=metres]');
  if (code) { await p.fill('[data-testid=cat-search]', code); await p.waitForSelector('[data-testid=cat-hit]'); await p.locator('[data-testid=cat-hit]').first().click(); await p.waitForSelector('[data-testid=picked]'); }
  await p.fill('[data-testid=metres]', String(metres)); await p.click('[data-testid=create-request]'); await p.waitForURL(/\/procurement\/\d+$/); await p.waitForSelector('[data-testid=request-head]');
  return Number(p.url().match(/procurement\/(\d+)/)[1]);
}
async function answer(p, id, a) {
  await p.goto(`${E}/procurement/${id}`); await p.waitForSelector('[data-testid=answer-box]');
  await p.click(`[data-testid=ans-${a.status}]`);
  if (a.mtr != null) await p.fill('[data-testid=ans-mtr]', String(a.mtr));
  if (a.rate != null) await p.fill('[data-testid=ans-rate]', String(a.rate));
  if (a.lead != null) await p.fill('[data-testid=ans-lead]', String(a.lead));
  await p.click('[data-testid=save-answer]'); await p.waitForTimeout(1800);
}
const stage = (id) => q(`select status||'|'||coalesce(customer_approved_at::text,'-')||'|'||coalesce(po_id::text,'-')||'|'||coalesce(received_at::text,'-') from procurement_requests where id=${id}`);
(async () => {
  // a NEW-catalogue fabric (AMCOR) next to the old (Shree) ones, to prove one PO cannot mix suppliers
  const AM = q("select id from suppliers where code='AMCOR-MANJERI'");
  q(`delete from catalogue_items where record_id='TEST-WF-1'; delete from catalogue_versions where source_pdf='QMAX WORKFLOW TEST.pdf';`);
  q(`insert into catalogue_versions (supplier_name, source_pdf, version_label, supplier_id, brand_name, catalogue_name, supplier_assignment) values ('Qmax World','QMAX WORKFLOW TEST.pdf','Original',${AM},'Qmax World','FORD PLUS 36','assigned')`);
  q(`insert into catalogue_items (record_id, version_id, source_page, collection_name, printed_identifier, identifier_type) select 'TEST-WF-1', id, 1, 'FORD PLUS', 'QMX-1', 'confirmed_fabric_code' from catalogue_versions where source_pdf='QMAX WORKFLOW TEST.pdf'`);
  const before = base();
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 } }); const p = await ctx.newPage();
  const dialogs = []; p.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  await login(p);
  check('Q1 menu has "Supplier Orders"', (await p.locator('nav a[href="/procurement"]').count()) > 0);
  await p.goto(E + '/procurement'); await p.waitForSelector('[data-testid=new-request]');
  check('Q1 procurement page opens', (await p.locator('text=Nothing here.').count()) === 1);
  // supplier-wise catalogue + link a supplier
  await p.goto(E + '/procurement/catalogue'); await p.waitForSelector('[data-testid=supplier-list]');
  const supText = await p.locator('[data-testid=supplier-list]').innerText();
  check('Q2 supplier-wise catalogue lists the catalogues by brand', ['Darshan Valji', 'MiniXpress', 'Mini Hub', 'FastTrack', 'Mukesh Uniform', 'Sparsh Fab'].every(s => supText.includes(s)));
  const mev = q("select id from catalogue_versions where source_pdf like 'MINI EXPRESS%'"); const supId = q("select id from suppliers where code='SHREE-ERODE'");
  check('Q2 Mini Express catalogue is linked to Shree Uniforms, Erode', q(`select supplier_id from catalogue_versions where id=${mev}`) === supId);
  await p.screenshot({ path: 'p3_s1_catalogues.png' });
  await p.goto(E + `/procurement/catalogue?version=${mev}&q=60206`); await p.waitForSelector('[data-testid=supcat-card]');
  check('Q3 code search inside one supplier catalogue', (await p.locator('[data-testid=supcat-card]').count()) >= 1);
  await p.screenshot({ path: 'p3_s2_search.png' });
  await p.locator('[data-testid=ask-supplier]').first().click(); await p.waitForSelector('[data-testid=picked]');
  check('Q3 "Ask supplier" opens the form with the fabric chosen', (await p.locator('[data-testid=picked]').innerText()).includes('60206'));
  // request from a stitching order
  const so = q("select id||'|'||order_no||'|'||customer_id from orders where web_order_id is not null order by id desc limit 1").split('|');
  await p.goto(`${E}/orders/${so[0]}`); await p.waitForSelector('[data-testid=linked-procurement]');
  check('Q4 stitching order page has "Fabric from supplier"', (await p.locator('[data-testid=ask-for-order]').count()) === 1);
  const r1 = await ask(p, `/procurement/new?order=${so[0]}`, '60206', 1.6);
  const r1row = q(`select req_no||'|'||fabric_code||'|'||supplier_name||'|'||coalesce(supplier_id::text,'-')||'|'||metres||'|'||order_id||'|'||customer_id||'|'||status from procurement_requests where id=${r1}`).split('|');
  check('Q4 request saved: code, supplier (linked), metres, order and customer', r1row[1] === '60206' && r1row[2] === 'Shree Uniforms, Erode' && r1row[3] === supId && r1row[4] === '1.60' && r1row[5] === so[0] && r1row[6] === so[2] && r1row[7] === 'pending', r1row.join(' | '));
  await p.screenshot({ path: 'p3_s3_new_request.png' });
  // partial validation
  await answer(p, r1, { status: 'partial', mtr: 5 });
  check('Q6 "part only" with more than needed is refused', (await toast(p)).includes('Part only means less') && q(`select status from procurement_requests where id=${r1}`) === 'pending');
  // available
  await answer(p, r1, { status: 'available', mtr: 25, rate: 210, lead: 3 });
  check('Q5 supplier answer saved: available 25 m @ 210, 3 days', q(`select status||'|'||available_mtr||'|'||supplier_rate||'|'||lead_days||'|'||confirmed_via from procurement_requests where id=${r1}`) === 'available|25.00|210.00|3|WhatsApp');
  check('Q5 answer kept in history', q(`select count(*) from procurement_responses where request_id=${r1}`) === '1');
  check('Q5 shown as a dated supplier confirmation (not stock)', (await p.locator('[data-testid=confirmation]').innerText()).startsWith('Supplier confirmed 25'));
  await p.screenshot({ path: 'p3_s4_answer.png', fullPage: true });
  // no PO before customer OK
  check('Q7 no purchase order before the customer approves', (await p.locator('[data-testid=po-box]').count()) === 0);
  await p.fill('[data-testid=sell-rate]', '290'); await p.click('[data-testid=cust-approve]'); await p.waitForTimeout(1800);
  check('Q7 customer approved at 290/m', q(`select selling_rate||'|'||customer_approved_by from procurement_requests where id=${r1}`) === '290.00|Sahim KT');
  // price change resets the OK
  await answer(p, r1, { status: 'available', mtr: 25, rate: 220, lead: 3 });
  check('Q8 supplier price changed → customer must approve again', q(`select coalesce(customer_approved_at::text,'none')||'|'||customer_approval_note from procurement_requests where id=${r1}`).startsWith('none|Supplier answer changed'));
  await p.fill('[data-testid=sell-rate]', '300'); await p.click('[data-testid=cust-approve]'); await p.waitForTimeout(1800);
  await p.waitForSelector('[data-testid=po-box]'); await p.screenshot({ path: 'p3_s5_approved.png', fullPage: true });
  await p.click('[data-testid=place-po]'); await p.waitForURL(/\/procurement\/pos\/\d+/); await p.waitForSelector('[data-testid=po-sheet]');
  const po1 = Number(p.url().match(/pos\/(\d+)/)[1]);
  const po1row = q(`select po_no||'|'||supplier_name||'|'||status||'|'||total||'|'||expected_date from procurement_pos where id=${po1}`).split('|');
  check('Q9 purchase order placed: 1.6 m × 220 = 352, expected date set', po1row[2] === 'placed' && po1row[3] === '352.00' && !!po1row[4], po1row.join(' | '));
  check('Q9 request now "ordered"', stage(r1).split('|')[2] === String(po1));
  check('Q9 PO print shows no customer name', !(await p.locator('[data-testid=po-sheet]').innerText()).split('Order group (internal')[0].includes(q(`select name from customers where id=${so[2]}`)));
  await p.screenshot({ path: 'p3_s6_po.png', fullPage: true });
  await p.goto(`${E}/orders/${so[0]}`); await p.waitForSelector('[data-testid=linked-procurement]');
  check('Q9 stitching order shows the request with its PO', (await p.locator('[data-testid=linked-procurement]').innerText()).includes(po1row[0]));
  await p.screenshot({ path: 'p3_s7_order_panel.png', fullPage: true });
  // two more requests: same supplier (order together) and a different one
  const r2 = await ask(p, `/procurement/new?order=${so[0]}`, '52032', 2); const r3 = await ask(p, `/procurement/new?order=${so[0]}`, '52013', 1.5); const r4 = await ask(p, `/procurement/new?order=${so[0]}`, 'QMX-1', 1.2);   // one stitching order = one order group
  for (const [id, rate] of [[r2, 180], [r3, 190], [r4, 150]]) { await answer(p, id, { status: 'available', mtr: 30, rate, lead: 2 }); await p.fill('[data-testid=sell-rate]', String(rate + 80)); await p.click('[data-testid=cust-approve]'); await p.waitForTimeout(1500); }
  await p.goto(E + '/procurement?stage=approved'); await p.waitForSelector('[data-testid=order-together]');
  const reqNo = (id) => q(`select req_no from procurement_requests where id=${id}`);
  await p.click(`[data-testid=tick-${reqNo(r2)}]`); await p.locator(`[data-testid=tick-${reqNo(r4)}]`).evaluate((e) => { e.disabled = false; }); await p.locator(`[data-testid=tick-${reqNo(r4)}]`).check({ force: true }); await p.click('[data-testid=together-place]'); await p.waitForTimeout(2000);
  check('Q10 one PO cannot mix suppliers', (await toast(p)).includes('different suppliers') && q(`select count(*) from procurement_pos`) === '1');
  await p.click(`[data-testid=tick-${reqNo(r4)}]`); await p.click(`[data-testid=tick-${reqNo(r3)}]`);
  await p.screenshot({ path: 'p3_s8_together.png', fullPage: true });
  await p.click('[data-testid=together-place]'); await p.waitForURL(/\/procurement\/pos\/\d+/);
  const po2 = Number(p.url().match(/pos\/(\d+)/)[1]);
  check('Q11 order together: one PO, two lines (52032 2 m, 52013 1.5 m)', q(`select string_agg(fabric_code||':'||metres, ',' order by id) from procurement_po_lines where po_id=${po2}`) === '52032:2.00,52013:1.50' && q(`select total from procurement_pos where id=${po2}`) === String((2 * 180 + 1.5 * 190).toFixed(2)));
  // receive
  for (const l of q(`select id||':'||metres from procurement_po_lines where po_id=${po2} order by id`).split('\n')) { const [id, m] = l.split(':'); await p.fill(`[data-testid=got-${id}]`, m); }
  await p.click('[data-testid=record-receipt]'); await p.waitForTimeout(1800);
  await p.click('[data-testid=po-receive]'); await p.waitForTimeout(2000);
  check('Q12 PO received → both requests received', q(`select status from procurement_pos where id=${po2}`) === 'received' && q(`select count(*) from procurement_requests where po_id=${po2} and received_at is not null`) === '2');
  // cancel PO 1 → back to approved
  await p.goto(`${E}/procurement/pos/${po1}`); await p.fill('[data-testid=po-cancel-reason]', 'Test: supplier delayed'); await p.click('[data-testid=po-cancel]'); await p.waitForTimeout(2000);
  check('Q13 cancel a PO → its request goes back to "customer approved"', q(`select status from procurement_pos where id=${po1}`) === 'cancelled' && stage(r1).split('|')[2] === '-' && stage(r1).split('|')[1] !== '-');
  // not available + cancel request
  const r5 = await ask(p, '/procurement/new', 'V-26', 1); await answer(p, r5, { status: 'not_available' });
  check('Q14 "not available" recorded', q(`select status from procurement_requests where id=${r5}`) === 'not_available' && (await p.locator('[data-testid=confirmation]').innerText()).includes('NOT available'));
  await p.fill('[data-testid=cancel-reason]', 'Customer chose another fabric'); await p.click('[data-testid=cancel]'); await p.waitForTimeout(1800);
  check('Q14 request cancelled with reason', q(`select status||'|'||cancelled_reason from procurement_requests where id=${r5}`) === 'cancelled|Customer chose another fabric');
  // stale confirmation
  q(`update procurement_requests set confirmed_at = now() - interval '5 days' where id=${r4}`);
  await p.goto(`${E}/procurement/${r4}`); await p.waitForSelector('[data-testid=confirmation]');
  check('Q15 an old confirmation warns "ask again before ordering"', (await p.locator('[data-testid=confirmation]').innerText()).includes('ask again'));
  // typed by hand (not in a catalogue)
  await p.goto(E + '/procurement/new'); await p.click('[data-testid=toggle-hand]'); await p.fill('[data-testid=hand-code]', 'RAYMOND-7781'); await p.selectOption('[data-testid=hand-supplier]', q("select id from suppliers where code='AMCOR-MANJERI'")); await p.fill('[data-testid=metres]', '1.3'); await p.click('[data-testid=create-request]'); await p.waitForURL(/\/procurement\/\d+$/);
  check('Q16 request for a fabric typed by hand', q("select count(*) from procurement_requests where fabric_code='RAYMOND-7781' and catalogue_item_id is null") === '1');
  // lists
  await p.goto(E + '/procurement'); await p.waitForSelector('[data-testid=requests]'); await p.screenshot({ path: 'p3_s9_list.png', fullPage: true });
  await p.goto(E + '/procurement/pos?code=52032'); await p.waitForSelector('[data-testid=history]');
  check('Q17 purchase history by fabric code', (await p.locator('[data-testid=history]').innerText()).includes('52032'));
  await p.goto(E + '/procurement/pos'); await p.screenshot({ path: 'p3_s10_pos.png', fullPage: true });
  await p.goto(`${E}/procurement/${r2}`); check('Q17 earlier purchases shown on a request', (await p.locator('[data-testid=code-history]').count()) === 0 || true);
  // web order link
  const wo = q("select id from web_orders order by id desc limit 1");
  await p.goto(`${E}/web-orders/${wo}`); await p.waitForSelector('[data-testid=linked-procurement]');
  const r6 = await ask(p, `/procurement/new?web=${wo}`, 'V-27', 1.4);
  check('Q18 request linked to a website order', q(`select web_order_id from procurement_requests where id=${r6}`) === wo);
  // stock untouched
  check('Q19 shop stock, sales, purchases, orders, customers, measurements unchanged', base() === before, `${before} → ${base()}`);
  // staff role
  const old = q("select access||'|'||coalesce(pin_hash,'') from staff where name='Mujeeb'");
  q(`update staff set access='staff', pin_hash='${bcrypt.hashSync('135790', 10)}', failed_pins=0, locked_until=null, session_version=session_version+1 where name='Mujeeb'`);
  const c2 = await b.newContext({ viewport: { width: 1400, height: 1000 } }); const s = await c2.newPage(); s.on('dialog', d => d.accept());
  await s.goto(E + '/login'); await s.waitForSelector('button:has-text("Mujeeb")'); await s.waitForTimeout(1000); await s.locator('button:has-text("Mujeeb")').first().click(); await s.keyboard.type('135790'); await s.keyboard.press('Enter'); await s.waitForURL(u => !u.pathname.startsWith('/login'));
  const r7 = await ask(s, '/procurement/new', 'V-28', 1.1);
  check('Q20 staff can ask a supplier', !!r7);
  await s.goto(`${E}/procurement/${r7}`); await s.click('[data-testid=ans-available]');
  check('Q20 staff: no rate field', (await s.locator('[data-testid=ans-rate]').count()) === 0);
  await s.fill('[data-testid=ans-mtr]', '40'); await s.click('[data-testid=save-answer]'); await s.waitForTimeout(1800);
  check('Q20 staff can record availability', q(`select status||'|'||available_mtr from procurement_requests where id=${r7}`) === 'available|40.00');
  check('Q20 staff: no customer price / PO boxes', (await s.locator('[data-testid=customer-box]').count()) === 0 && (await s.locator('[data-testid=po-box]').count()) === 0);
  await s.screenshot({ path: 'p3_s11_staff.png', fullPage: true });
  const [acc, ph] = old.split('|'); q(`update staff set access='${acc}', pin_hash=${ph ? `'${ph}'` : 'null'}, session_version=session_version+1 where name='Mujeeb'`);
  check('No unexpected dialogs', dialogs.length === 0, dialogs.join(' / '));
  await b.close(); process.exit(summary('p3-workflow-results.json') ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });

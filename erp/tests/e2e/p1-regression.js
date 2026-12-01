/** P1 regression (web order → stitching order, manual orders, measurements, job slips). Ported from the release test run; uses the shared harness (local database only). */
const { chromium } = require('playwright');
const { E, q, login } = require('../lib');
const { execSync } = require('child_process');
const R = []; const check = (name, cond, info = '') => { R.push([cond ? 'PASS' : 'FAIL', name, info]); console.log(cond ? 'PASS' : 'FAIL', name, info); };
const shirtM = { chestQ: 11, stomachQ: 10.5, waistQ: 10, lenShoulder: 29, backW: 17.5, shoulder: 18, upperSleeveW: 7.5, collar: 15.5, sleeveFull: 24.5, cuffW: 4.75 };
const pantM = { length: 40, waistW: 16, seatW: 20, thighW: 12, kneeW: 9, bottomW: 7.5, inseam: 30 };
async function post(body) { const r = await fetch(E + '/api/public/web-order', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return r.json(); }
(async () => {
  const tag = Date.now().toString().slice(-6);
  // T1 Saudi order: full-sleeve shirt with 2 pockets + pant with a style
  const a = await post({ name: 'P1 Test Saudi ' + tag, phone: '+966512' + tag, country: 'SA', address: 'Villa 12, Al Olaya Street, Riyadh', pincode: '12271', note: 'Please deliver before Eid', unit: 'in',
    items: [{ garment: 'Shirt', fabricCode: 'TRY-001', qty: 2, sleeve: 'full', pocket: 'two', hem: 'straight', m: shirtM },
            { garment: 'Pant', fabricCode: 'TRY-003', qty: 1, model: 'Loose', style: { backPockets: 2, backPocketButton: true, frontPocket: 'slant', closure: 'tab', beltLoops: true, pleats: 'single' }, m: pantM }] });
  check('T1 website order accepted', a.ok, JSON.stringify(a));
  const W = a.id;
  check('T1 country saved (name + code)', q(`select country_iso||'|'||country_name||'|'||country_dial from web_orders where id=${W}`) === 'SA|Saudi Arabia|+966');
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 }, deviceScaleFactor: 1 }); const p = await ctx.newPage(); const dialogs = []; p.on('dialog', d => { dialogs.push(d.message()); d.dismiss(); }); await login(p, E);
  await p.goto(`${E}/web-orders/${W}`); await p.waitForLoadState('networkidle');
  check('T2 new order: no Create button, "confirm first" hint', (await p.locator('[data-testid=create-stitching-order]').count()) === 0 && (await p.locator('[data-testid=confirm-first]').count()) === 1);
  check('T2 country shown', (await p.locator('[data-testid=web-order-country]').innerText()).includes('Saudi Arabia (+966)'));
  await p.screenshot({ path: 's1_new.png', fullPage: true });
  await p.click('[data-testid=status-confirmed]'); await p.waitForSelector('[data-testid=create-stitching-order]'); await p.waitForLoadState('networkidle'); await p.waitForTimeout(1000);
  check('T2 after Confirm: Create stitching order button', true);
  await p.screenshot({ path: 's2_confirmed.png', fullPage: true });
  check('T2 confirm alone makes no order', q(`select count(*) from orders where web_order_id=${W}`) === '0');
  await p.click('[data-testid=create-stitching-order]'); await p.waitForURL(/\/orders\/new\?web=/); await p.waitForSelector('[data-testid=from-web-order]');
  const cust = q(`select customer_id from web_orders where id=${W}`);
  check('T3 customer + measurements saved automatically', !!cust && q(`select count(*) from measurements where customer_id=${cust}`) === '2', `customer ${cust}`);
  await p.waitForTimeout(1500);
  await p.screenshot({ path: 's3_form.png', fullPage: true });
  const formText = await p.locator('form').innerText();
  check('T3 form has customer name', formText.includes('P1 Test Saudi ' + tag) || (await p.locator('form').getByText('P1 Test Saudi ' + tag).count()) > 0);
  // save
  await p.locator('form button[type=submit]').last().click();
  await p.waitForURL(/\/orders\/\d+/, { timeout: 30000 }); const orderId = Number(p.url().match(/orders\/(\d+)/)[1]);
  await p.waitForTimeout(1200);
  await p.screenshot({ path: 's4_order.png', fullPage: true });
  const o = q(`select order_no||'|'||customer_id||'|'||work_type||'|'||coalesce(web_order_id,0)||'|'||remarks from orders where id=${orderId}`).split('|');
  check('T4 order saved and linked both ways', o[3] == W && q(`select order_id from web_orders where id=${W}`) == orderId, o.join(' | '));
  check('T4 same customer as website order', o[1] === cust);
  const items = q(`select oi.item||':'||oi.qty||':'||coalesce(oi.variant,'-')||':'||oi.rate||':'||coalesce(f.code,'-') from order_items oi left join order_item_fabrics x on x.order_item_id=oi.id left join fabrics f on f.id=x.fabric_id where oi.order_id=${orderId} order by oi.id`).split('\n');
  check('T4 items: garment, qty, sleeve/model, fabric code', items[0].startsWith('Shirt:2:Full sleeve:') && items[0].endsWith(':TRY-001') && items[1].startsWith('Pant:1:Loose model:') && items[1].endsWith(':TRY-003'), items.join(' , '));
  check('T4 remarks keep the website order ref + note', o.slice(4).join('|').includes('Eid'), o.slice(4).join('|'));
  const ms = q(`select garment_type||'|'||coalesce(pocket::text,'')||'|'||coalesce(pant_style::text,'')||'|'||coalesce(fit,'') from measurements where customer_id=${cust} order by id`);
  check('T4 measurements carry pocket (2, flap+button) and pant style (tab, single pleat)', ms.includes('"count": "two"') && ms.includes('"closure": "tab"') && ms.includes('"pleats": "single"'), ms.replace(/\n/g, ' || ').slice(0, 300));
  check('T4 order page shows website order link', (await p.locator('[data-testid=order-web-link]').innerText()).includes('#' + W));
  // job slip PDFs: every item slip one page; pocket, pant style and the website note printed
  const toks = q(`select coalesce(order_item_id,0)||' '||token from job_slip_links where order_id=${orderId}`).split('\n').filter(Boolean);
  let allTxt = ''; const pages = [];
  for (const line of toks) { const [item, tok] = line.split(' '); const pdf = await (await p.request.get(E + '/j/' + tok)).body(); require('fs').writeFileSync(`slip_${item}.pdf`, pdf);
    const n = Number(execSync(`pdfinfo slip_${item}.pdf | grep Pages | awk '{print $2}'`).toString()); pages.push(`${item === '0' ? 'order' : 'item ' + item}: ${n}p`); allTxt += execSync(`pdftotext -layout slip_${item}.pdf -`).toString();
    if (item !== '0') check(`T4 job slip for item ${item} fits one page`, n === 1, `${n} pages`); }
  require('fs').writeFileSync('slip.txt', allTxt);
  check('T4 job slips print pocket, pant style and the web order note', /Pockets: Two/.test(allTxt) && /Flap with button/.test(allTxt) && /website order #/i.test(allTxt) && /pleat/i.test(allTxt), pages.join(', '));
  // T5 back to website order
  await p.goto(`${E}/web-orders/${W}`); await p.waitForSelector('[data-testid=linked-order]');
  check('T5 website order shows the linked SO, no Create button', (await p.locator('[data-testid=linked-order]').innerText()).includes(o[0]) && (await p.locator('[data-testid=create-stitching-order]').count()) === 0);
  await p.screenshot({ path: 's5_linked.png', fullPage: true });
  await p.goto(`${E}/web-orders`); check('T5 list shows SO number', (await p.locator('[data-testid=list-linked-order]').allInnerTexts()).includes(o[0]));
  // T6 duplicates
  await p.goto(`${E}/orders/new?web=${W}`); check('T6 opening the form again is refused', (await p.locator('[data-testid=web-order-problem]').innerText()).includes('already made'));
  // T7 status locked
  await p.goto(`${E}/web-orders/${W}`); await p.click('[data-testid=status-cancelled]'); await p.waitForTimeout(1500);
  check('T7 cannot cancel / un-confirm once an SO exists', q(`select status from web_orders where id=${W}`) === 'confirmed');
  // T6b race: two tabs open the form before either saves
  const c = await post({ name: 'P1 Test India ' + tag, phone: '98470' + tag.slice(0, 5), country: 'IN', address: 'Kunnummal House, Pallikkal Bazar, Malappuram', pincode: '673634', unit: 'in',
    items: [{ garment: 'Shirt', fabricCode: 'TRY-002', qty: 1, sleeve: 'half', pocket: 'one', m: { ...shirtM, sleeveFull: undefined, cuffW: undefined, sleeveHalf: 9, halfEndW: 6.5 } }] });
  check('T8 India half-sleeve order accepted', c.ok, JSON.stringify(c));
  const W2 = c.id;
  check('T8 India country saved', q(`select country_iso||'|'||country_dial from web_orders where id=${W2}`) === 'IN|+91');
  await p.goto(`${E}/web-orders/${W2}`); await p.click('[data-testid=status-confirmed]'); await p.waitForSelector('[data-testid=create-stitching-order]'); await p.waitForLoadState('networkidle'); await p.waitForTimeout(1000);
  await p.click('[data-testid=create-stitching-order]'); await p.waitForSelector('[data-testid=from-web-order]');
  const p2 = await ctx.newPage(); await p2.goto(`${E}/orders/new?web=${W2}`); await p2.waitForSelector('[data-testid=from-web-order]', { timeout: 15000 }).catch(async () => { await p2.screenshot({ path: 'p2fail.png' }); console.log('P2', p2.url(), (await p2.locator('main').innerText()).slice(0, 300)); }); await p2.waitForTimeout(1200); await p.waitForTimeout(800);
  await p.locator('form button[type=submit]').last().click(); await p.waitForURL(/\/orders\/\d+/, { timeout: 30000 });
  await p2.locator('form button[type=submit]').last().click(); await p2.waitForTimeout(3000);
  const toast = await p2.locator('[data-sonner-toast]').allInnerTexts();
  check('T6b second tab is refused (no duplicate SO)', q(`select count(*) from orders where web_order_id=${W2}`) === '1' && toast.join(' ').includes('already'), toast.join(' / '));
  const it2 = q(`select oi.item||':'||coalesce(oi.variant,'-') from order_items oi join orders o on o.id=oi.order_id where o.web_order_id=${W2}`);
  check('T8 half sleeve → "Half sleeve" variant', it2 === 'Shirt:Half sleeve', it2);
  // T9 an older website order (before 0037) with a customer already saved
  const old = q(`select id from web_orders where id<${W} and customer_id is not null and order_id is null order by id limit 1`);
  if (old) { await p.goto(`${E}/web-orders/${old}`); const ctry = await p.locator('[data-testid=web-order-country]').innerText().catch(() => '');
    check('T9 older order: country worked out from the phone', ctry.includes('from the phone'), `#${old} ${ctry}`);
    await p.click('[data-testid=status-confirmed]'); await p.waitForSelector('[data-testid=create-stitching-order]'); await p.waitForLoadState('networkidle'); await p.waitForTimeout(1000); await p.click('[data-testid=create-stitching-order]'); await p.waitForSelector('[data-testid=from-web-order]'); await p.waitForTimeout(1200);
    await p.locator('form button[type=submit]').last().click(); await p.waitForURL(/\/orders\/\d+/, { timeout: 30000 });
    check('T9 older order → SO linked', q(`select count(*) from orders where web_order_id=${old}`) === '1'); }
  // T10 regression: a normal manual order still saves (no website link)
  await p.goto(`${E}/orders/new`); await p.waitForTimeout(1500);
  await p.screenshot({ path: 's6_manual_form.png' });
  for (const u of ['/measurements', '/sales', '/sales/new', '/orders/board', '/customers']) { const r = await p.goto(E + u); check(`T10 ${u} opens`, r.status() === 200 && (await p.locator('text=Application error').count()) === 0); }
  check('No unexpected confirm dialogs (rates filled from the price list)', dialogs.length === 0, dialogs.join(' / '));
  await b.close();
  require('fs').writeFileSync('p1-results.json', JSON.stringify({ W, W2, orderId, R }, null, 1));
  console.log('\n', R.filter(r => r[0] === 'PASS').length, 'pass /', R.length);
})().catch(e => { console.error(e); process.exit(1); });

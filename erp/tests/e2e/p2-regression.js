/** P2 regression (catalogue review screens, approvals, publishing flags, thumbnails, staff view). Ported from the release test run; needs a local copy that holds the P2 catalogue data and the media server on CATALOGUE_MEDIA_URL. */
const { chromium } = require('playwright');
const { E, q, login } = require('../lib');
const R = []; const check = (n, c, i = '') => { R.push([c ? 'PASS' : 'FAIL', n, i]); console.log(c ? 'PASS' : 'FAIL', n, i); };
const bcrypt = require('bcryptjs');
async function imgsOk(p) { return p.evaluate(async () => { const ims = [...document.querySelectorAll('[data-testid=swatch-grid] img')]; await Promise.all(ims.map(i => i.complete ? 0 : new Promise(r => { i.onload = i.onerror = r; }))); return { n: ims.length, bad: ims.filter(i => !i.naturalWidth).map(i => i.src) }; }); }
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 } }); const p = await ctx.newPage();
  const dialogs = []; p.on('dialog', d => { dialogs.push(d.message()); d.accept(); });
  await login(p, E);
  await p.goto(E + '/catalogue'); await p.waitForSelector('[data-testid=catalogue-summary]');
  const sum = await p.locator('[data-testid=catalogue-summary]').innerText();
  check('S1 review screen opens; all 2795 pending, 0 approved, 0 on the website', sum.includes('Pending 2795') && sum.includes('Approved 0') && sum.includes('On the website: 0'), sum.replace(/\n/g, ' '));
  let im = await imgsOk(p); check('S2 first page: every thumbnail loads', im.n === 48 && im.bad.length === 0, `${im.n} images, ${im.bad.length} broken`);
  await p.screenshot({ path: 'p2_s1_pending.png' });
  // confirmed codes
  await p.goto(E + '/catalogue?status=pending&type=confirmed_fabric_code'); await p.waitForSelector('[data-testid=swatch-card]');
  check('S3 filter: 98 confirmed fabric codes', (await p.locator('[data-testid=list-total]').innerText()).startsWith('98 swatches'));
  im = await imgsOk(p); check('S3 re-cut pictures load (page 1)', im.bad.length === 0 && im.n === 48, `${im.n} / broken ${im.bad.length}`);
  await p.screenshot({ path: 'p2_s2_confirmed.png' });
  // dialog
  await p.locator('[data-record=SX-00162] button[aria-label^=Open]').click(); await p.waitForSelector('[data-testid=dialog-image]'); await p.waitForTimeout(1500);
  const dimg = await p.evaluate(() => [...document.querySelectorAll('[role=dialog] img')].map(i => [i.naturalWidth, i.src.split('/').slice(-2).join('/')]));
  check('S4 detail: re-cut picture + earlier crop + original PDF page shown', dimg.length === 3 && dimg.every(d => d[0] > 0), JSON.stringify(dimg));
  await p.screenshot({ path: 'p2_s3_detail.png' });
  await p.keyboard.press('Escape');
  // approve one
  const code159 = q("select printed_identifier from catalogue_items where record_id='SX-00162'");
  await p.locator('[data-record=SX-00162] [data-testid=approve]').click(); await p.waitForTimeout(2000);
  const r159 = q("select review_status||'|'||reviewed_by||'|'||publication_status||'|'||order_enquiry_enabled from catalogue_items where record_id='SX-00162'");
  check(`S5 approve ${code159}: approved by Sahim KT, still unpublished, enquiry off`, r159 === 'approved|Sahim KT|unpublished|false', r159);
  // reject needs a reason
  await p.goto(E + '/catalogue?status=all&type=confirmed_fabric_code'); await p.waitForSelector('[data-testid=swatch-card]');
  await p.locator('[data-record=SX-00160] [data-testid=reject]').click(); await p.waitForSelector('[data-testid=reject-confirm]');
  check('S6 reject without a reason is not possible', await p.locator('[data-testid=reject-confirm]').isDisabled());
  await p.fill('[data-testid=reject-note]', 'Test: glare hides the fabric'); await p.click('[data-testid=reject-confirm]'); await p.waitForTimeout(2000);
  check('S6 reject with a reason', q("select review_status||'|'||review_note from catalogue_items where record_id='SX-00160'") === 'rejected|Test: glare hides the fabric');
  await p.locator('[data-record=SX-00160] [data-testid=to-pending]').click(); await p.waitForTimeout(2000);
  check('S7 back to pending clears the decision', q("select review_status||'|'||coalesce(review_note,'-')||'|'||coalesce(reviewed_by,'-') from catalogue_items where record_id='SX-00160'") === 'pending|-|-');
  // duplicate image mapping
  const [a, bb] = q("select record_id from catalogue_items where image_sha256 = (select image_sha256 from catalogue_items where record_id = (select record_id from catalogue_items where review_flags ? 'same_image_two_codes' order by record_id limit 1)) order by record_id limit 2").split('\n');
  await p.goto(E + `/catalogue?status=all&q=${q(`select printed_identifier from catalogue_items where record_id='${a}'`)}`); await p.waitForSelector(`[data-record=${a}]`);
  await p.locator(`[data-record=${a}] [data-testid=approve]`).click(); await p.waitForTimeout(2000);
  await p.goto(E + `/catalogue?status=all&q=${q(`select printed_identifier from catalogue_items where record_id='${bb}'`)}`); await p.waitForSelector(`[data-record=${bb}]`);
  await p.locator(`[data-record=${bb}] [data-testid=approve]`).click(); await p.waitForTimeout(2500);
  const toasts = (await p.locator('[data-sonner-toast]').allInnerTexts()).join(' / ');
  check('S8 same picture cannot be approved for a second code', q(`select review_status from catalogue_items where record_id='${bb}'`) === 'pending' && toasts.includes('already approved'), `${a} approved, ${bb}: ${toasts.slice(0, 160)}`);
  let dbBlock = false; try { q(`update catalogue_items set review_status='approved' where record_id='${bb}'`); } catch { dbBlock = true; }
  check('S8 database index also blocks it (direct SQL)', dbBlock);
  await p.goto(E + `/catalogue?status=all&q=${q(`select printed_identifier from catalogue_items where record_id='${a}'`)}`); await p.waitForSelector(`[data-record=${a}]`); await p.locator(`[data-record=${a}] [data-testid=to-pending]`).click(); await p.waitForTimeout(1500);
  // unlabelled
  await p.goto(E + '/catalogue?status=all&type=unlabelled'); await p.waitForSelector('[data-testid=swatch-card]'); await p.locator('[data-testid=approve]').first().click(); await p.waitForTimeout(2000);
  check('S9 unlabelled sample cannot be approved', q("select review_status from catalogue_items where identifier_type='unlabelled'") === 'pending');
  // bulk approve 48 confirmed (page 1)
  await p.goto(E + '/catalogue?status=pending&type=confirmed_fabric_code'); await p.waitForSelector('[data-testid=swatch-card]');
  const glareOnPage = q("select count(*) from (select review_flags from catalogue_items where identifier_type='confirmed_fabric_code' and review_status='pending' order by record_id limit 48) x where review_flags ? 'source_glare'");
  await p.click('[data-testid=pick-all]'); await p.click('[data-testid=bulk-approve]'); await p.waitForTimeout(4000);
  const appr = q("select count(*) from catalogue_items where review_status='approved'");
  check('S10 bulk approve (with confirmation): approves the 48 on the page except glare ones', appr === String(1 + 48 - Number(glareOnPage)) && dialogs.some(d => d.startsWith('Approve 48')) && q("select count(*) from catalogue_items where review_status='approved' and review_flags ? 'source_glare'") === '0', `${appr} approved, ${glareOnPage} glare skipped`);
  await p.goto(E + '/catalogue?status=approved'); await p.waitForSelector('[data-testid=swatch-card]'); await p.screenshot({ path: 'p2_s4_approved.png' });
  check('S11 still nothing published (no website change)', q("select count(*) from catalogue_items where publication_status <> 'unpublished' or order_enquiry_enabled") === '0');
  // a page from each filter loads its pictures (pending identifiers, swatch-number-only, page 20 of all)
  for (const u of ['/catalogue?status=pending&type=pending_identifier', '/catalogue?status=pending&type=swatch_number_only', '/catalogue?status=all&page=20', '/catalogue?status=all&flag=same_image_two_codes']) { await p.goto(E + u); await p.waitForSelector('[data-testid=swatch-card]'); im = await imgsOk(p); check(`S12 pictures load: ${u}`, im.bad.length === 0 && im.n > 0, `${im.n} images`); }
  // roles: partner sees, cannot act; staff cannot open
  const old = q("select access||'|'||coalesce(pin_hash,'') from staff where name='Mujeeb'"); const hash = bcrypt.hashSync('135790', 10);
  q(`update staff set access='partner', pin_hash='${hash}', failed_pins=0, locked_until=null where name='Mujeeb'`);
  const c2 = await b.newContext({ viewport: { width: 1400, height: 1000 } }); const p2 = await c2.newPage();
  await p2.goto(E + '/login'); await p2.waitForSelector('button:has-text("Mujeeb")'); await p2.waitForTimeout(1000); await p2.locator('button:has-text("Mujeeb")').first().click(); await p2.keyboard.type('135790'); await p2.keyboard.press('Enter'); await p2.waitForTimeout(4000);
  const rr = await p2.goto(E + '/catalogue'); await p2.waitForTimeout(1500);
  check('S13 partner: can see the review screen, no approve buttons', rr.status() === 200 && (await p2.locator('[data-testid=swatch-card]').count()) > 0 && (await p2.locator('[data-testid=approve]').count()) === 0);
  q("update staff set access='staff' where name='Mujeeb'"); q("update staff set session_version = session_version + 1 where name='Mujeeb'");
  const c3 = await b.newContext(); const p3 = await c3.newPage();
  await p3.goto(E + '/login'); await p3.waitForSelector('button:has-text("Mujeeb")'); await p3.waitForTimeout(1000); await p3.locator('button:has-text("Mujeeb")').first().click(); await p3.keyboard.type('135790'); await p3.keyboard.press('Enter'); await p3.waitForTimeout(4000);
  const r3 = await p3.goto(E + '/catalogue'); check('S13 staff: review screen not available', r3.status() === 404, String(r3.status()));
  const [acc, ph] = old.split('|'); q(`update staff set access='${acc}', pin_hash=${ph ? `'${ph}'` : 'null'} where name='Mujeeb'`);
  check('No unexpected dialogs', dialogs.length === 1, dialogs.join(' / '));
  await b.close(); console.log('\n', R.filter(r => r[0] === 'PASS').length, 'pass /', R.length);
  require('fs').writeFileSync('p2-results.json', JSON.stringify(R, null, 1));
})().catch(e => { console.error(e); process.exit(1); });

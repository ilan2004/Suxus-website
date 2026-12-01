/**
 * Real PDF of the supplier purchase order: Chromium prints the PO page to PDF with print CSS (what the "Print for the supplier" button produces),
 * the text is extracted with pdftotext and checked: no customer / school / group names, no free-text note, no selling rate, controlled instructions printed.
 * Needs a database where stage 4 has run (POs with customer names and secret notes). Writes po-<id>.pdf / .txt / .png into the current directory.
 */
const { chromium } = require("playwright");
const { E, q, check, summary, login } = require("../lib");
const { execSync } = require("node:child_process");
(async () => {
  const b = await chromium.launch(); const p = await (await b.newContext({ viewport: { width: 1200, height: 1600 } })).newPage();
  await login(p);
  const pos = q("select id from procurement_pos where note is not null order by id").split("\n").filter(Boolean);
  const custs = q("select distinct c.name from procurement_requests r join customers c on c.id=r.customer_id where c.name is not null").split("\n").filter(Boolean);
  const schools = q("select institution from bulk_orders where order_no like 'BO-V%'").split("\n").filter(Boolean);
  const bos = q("select order_no from bulk_orders where order_no like 'BO-V%'").split("\n").filter(Boolean);
  for (const id of pos) {
    await p.goto(`${E}/procurement/pos/${id}`); await p.waitForSelector("[data-testid=po-sheet]");
    await p.pdf({ path: `po-${id}.pdf`, format: "A4", printBackground: true, margin: { top: "12mm", bottom: "12mm", left: "10mm", right: "10mm" } });
    execSync(`pdftotext -layout po-${id}.pdf po-${id}.txt && pdftoppm -r 70 -png -f 1 -l 1 po-${id}.pdf po-${id}`);
    const t = require("node:fs").readFileSync(`po-${id}.txt`, "utf8");
    const note = q(`select note from procurement_pos where id=${id}`), codes = q(`select coalesce(instruction_codes::text,'') from procurement_pos where id=${id}`);
    const bad = [...custs, ...schools, ...bos, "bulk:", "order:", "web:", "solo:", note, "CONFIDENTIAL", "SECRET", "641.41", "733.77", "₹642", "₹734"].filter((s) => s && t.includes(s));
    check(`PDF-${id} the real PDF (${require("node:fs").statSync(`po-${id}.pdf`).size} bytes, ${(execSync(`pdfinfo po-${id}.pdf | grep Pages`).toString().match(/\d+/) || [])[0]} page) has NO customer / school / Bulk Order / group name, no free-text note, no selling rate`, bad.length === 0, bad.join(", "));
    check(`PDF-${id} it does carry the PO number, supplier, fabric lines and metres${/same_batch|confirm_dispatch|pack_per_shade|invoice_with_goods/.test(codes) ? " and the chosen coded instructions" : ""}`, /PO-\d+/.test(t) && /AMCOR|Shree/.test(t) && /CHEMISTRY|\d+\s*$/m.test(t) && (!/same_batch|confirm_dispatch|pack_per_shade|invoice_with_goods/.test(codes) || /Instructions/.test(t)), t.split("\n").filter(Boolean).slice(0, 4).join(" | "));
  }
  await b.close();
  process.exit(summary("po-pdf-results.json") ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

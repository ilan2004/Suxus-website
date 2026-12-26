import "server-only";
import { parseUnit } from "./units";
import { autoMrp } from "./mrp";
import ExcelJS from "exceljs";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";
import { getDb, schema, type DB } from "./db";
import { fabricsExt } from "./db/ext";
import { features } from "./db/features";
import { counters } from "./db/schema";
import { nextNumber } from "./numbering";
import { cleanDescription, qualityKey } from "./item-description";
import { intlOrAsTyped } from "./phone";
import { getSettings, saveSetting } from "./settings";
import type { Lists } from "./defaults";
import { linkSetupExpenses, splitSupplierName, tidySupplierNames } from "./supplier-link";
import { keyAmount, keyText, mergeRows, statLine } from "./import-merge";
import { deletedKeys, openingStockKey } from "./import-tombstone";

type Cell = ExcelJS.CellValue;

/** Plain value of a cell (formula result, rich text, hyperlink text …). */
function val(v: Cell): string | number | Date | boolean | null {
  if (v == null) return null;
  if (v instanceof Date) return v;
  if (typeof v === "object") {
    if ("result" in v) return val(v.result as Cell);
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("text" in v) return String(v.text);
    if ("error" in v) return null;
    return null;
  }
  return v;
}
const str = (v: Cell) => {
  const x = val(v);
  if (x == null) return null;
  const s = (x instanceof Date ? x.toISOString().slice(0, 10) : String(x)).trim();
  return s === "" ? null : s;
};
const n = (v: Cell) => {
  const x = val(v);
  if (x == null || x === "") return null;
  const num = typeof x === "number" ? x : Number(String(x).replace(/[₹,\s]/g, ""));
  return Number.isFinite(num) ? num : null;
};
const d = (v: Cell) => {
  const x = val(v);
  if (x instanceof Date) return x.toISOString().slice(0, 10);
  if (typeof x === "number") return new Date(Math.round((x - 25569) * 86400000)).toISOString().slice(0, 10); // Excel serial
  if (typeof x === "string") {
    const m = x.trim().match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/); // 08-09-2026
    if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
    if (/^\d{4}-\d{2}-\d{2}/.test(x)) return x.slice(0, 10);
  }
  return null;
};
const yes = (v: Cell) => /^y/i.test(str(v) ?? "");

/** Data rows (row 3 onwards, header in row 2) that have something in `keyCols`. */
function rows(ws: ExcelJS.Worksheet | undefined, keyCols: number[]) {
  const out: ExcelJS.Row[] = [];
  if (!ws) return out;
  ws.eachRow({ includeEmpty: false }, (row, i) => {
    if (i < 3) return;
    // Notes / headings typed across merged cells (e.g. "2. Two figures in red…") are not data
    const a = row.getCell(1);
    const b = row.getCell(2);
    if (b.isMerged && b.master?.address === a.address) return;
    if (keyCols.every((c) => str(row.getCell(c).value) != null)) out.push(row);
  });
  return out;
}

async function isEmpty(db: DB, table: typeof schema.customers | typeof schema.fabrics | typeof schema.setupExpenses | typeof schema.openingStock | typeof schema.purchases | typeof schema.cashBook) {
  const [r] = await db.select({ c: sql<number>`count(*)`.mapWith(Number) }).from(table);
  return r.c === 0;
}

async function bumpCounter(db: DB, key: string, value: number) {
  await db
    .insert(counters)
    .values({ key, value })
    .onConflictDoUpdate({ target: counters.key, set: { value: sql`greatest(${counters.value}, ${value})` } });
}

export type ImportReport = Record<string, string>;
export type ImportMode = "first" | "merge";

/** Column number (1-based) of a header in row 2 matching the pattern, e.g. "Entry ID". */
function headerCol(ws: ExcelJS.Worksheet | undefined, re: RegExp) {
  if (!ws) return null;
  let found: number | null = null;
  ws.getRow(2).eachCell((cell, col) => {
    if (found == null && re.test(str(cell.value) ?? "")) found = col;
  });
  return found;
}
const ENTRY_ID = /entry\s*id/i;

/**
 * Fabric Stock columns by heading. The ERP's own export is recognised by its "Total Cost" / "Balance Mtr" headings;
 * anything else is read as the Daily Operations Book (its fixed column numbers, where a heading is not found).
 */
function fabricColumns(sheet: ExcelJS.Worksheet | undefined) {
  const h = (re: RegExp) => headerCol(sheet, re);
  const isExport = h(/^total\s*cost/i) != null && h(/^balance\s*m/i) != null;
  const pick = (re: RegExp, book: number | null) => h(re) ?? (isExport ? null : book);
  return {
    code: pick(/fabric\s*code|^code$/i, 1),
    barcode: pick(/^barcode/i, 2),
    brand: pick(/^brand|quality/i, 3),
    type: pick(/^type$/i, 4),
    shade: pick(/^shade/i, 5),
    supplier: pick(/^supplier/i, 6),
    purchaseDate: pick(/purchase\s*date/i, 7),
    purchaseMtr: pick(/purchase\s*m(e)?tr|^bought/i, 8),
    costPerMtr: pick(/^cost\s*(\/|per)\s*m/i, 9),
    saleRate: pick(/^sale\s*rate/i, 11),
    remarks: pick(/^remarks/i, 15),
    composition: pick(/^composition/i, 17),
    colourFamily: pick(/colou?r\s*family/i, 18),
    // Metre / Piece — only in this ERP's export; blank or missing = Metre
    unit: h(/^unit$/i),
    // MRP — blank = automatic from the selling price
    mrp: h(/^mrp\b/i),
    // only in this ERP's export
    collection: h(/^collection$/i),
    ownDescription: h(/^own\s*item\s*description/i),
  };
}

/** Removes pictures / drawings / comments — the import only needs cell values, and ExcelJS can crash on some drawings. */
async function stripDrawings(buffer: ArrayBuffer) {
  const JSZip = (await import("jszip")).default;
  const zip = await JSZip.loadAsync(buffer);
  for (const name of Object.keys(zip.files)) {
    if (/^xl\/(drawings|media|comments|threadedComments|persons)\//.test(name) || /^xl\/comments\d*\.xml$/.test(name)) zip.remove(name);
  }
  for (const name of Object.keys(zip.files)) {
    if (/^xl\/worksheets\/sheet\d+\.xml$/.test(name)) {
      const xml = await zip.file(name)!.async("string");
      zip.file(name, xml.replace(/<drawing [^>]*\/>/g, "").replace(/<legacyDrawing [^>]*\/>/g, ""));
    }
    if (/^xl\/worksheets\/_rels\/.*\.rels$/.test(name)) {
      const xml = await zip.file(name)!.async("string");
      zip.file(name, xml.replace(/<Relationship [^>]*Type="[^"]*\/(drawing|vmlDrawing|comments)"[^>]*\/>/g, ""));
    }
    if (name === "[Content_Types].xml") {
      const xml = await zip.file(name)!.async("string");
      zip.file(name, xml.replace(/<Override [^>]*PartName="\/xl\/(drawings|comments)[^"]*"[^>]*\/>/g, ""));
    }
  }
  return zip.generateAsync({ type: "arraybuffer" });
}

async function loadWorkbook(buffer: ArrayBuffer) {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer);
    return wb;
  } catch {
    const clean = new ExcelJS.Workbook();
    await clean.xlsx.load(await stripDrawings(buffer));
    return clean;
  }
}

export async function importWorkbook(buffer: ArrayBuffer, mode: ImportMode = "first"): Promise<ImportReport> {
  const wb = await loadWorkbook(buffer);
  const db = await getDb();
  const report: ImportReport = {};
  const ws = (name: string) => wb.getWorksheet(name);

  /* ── Lists, shop info, piece rates, compositions, incentive slabs ── */
  const L = ws("Lists");
  if (L && mode === "merge") report.Settings = "kept as they are (merge mode does not change lists or shop details)";
  if (L && mode === "first") {
    const col = (c: number) => {
      const items: string[] = [];
      for (let r = 3; r <= 40; r++) {
        const s = str(L.getCell(r, c).value);
        if (s && !s.startsWith("◀")) items.push(s);
      }
      return items;
    };
    const current = await getSettings();
    const lists: Lists = {
      ...current.lists,
      workType: col(1),
      item: col(2),
      status: col(3),
      paymentMode: col(4),
      fabricType: col(5),
      cashCategory: col(8),
      setupCategory: col(9),
      partner: col(10),
      staffRole: col(11),
      payType: col(12),
      assetType: col(13),
      urgency: col(15),
      colourFamily: col(20),
    };
    for (const k of Object.keys(lists) as (keyof Lists)[]) if (!lists[k].length) lists[k] = current.lists[k];
    await saveSetting("lists", lists);

    const q = (r: number) => str(L.getCell(r, 17).value) ?? "";
    await saveSetting("shop", {
      ...current.shop,
      name: q(3) || current.shop.name,
      tagline: q(4),
      services: q(5),
      address1: q(6),
      address2: q(7),
      phone: q(8),
      email: q(9),
      gstin: q(10),
      footer: q(11) || current.shop.footer,
    });

    const comps = col(18).map((name, i) => ({ name, prefix: col(19)[i] ?? "OTH" }));
    if (comps.length) await saveSetting("compositions", comps);

    const rates: Record<string, number> = {};
    for (let r = 3; r <= 40; r++) {
      const item = str(L.getCell(r, 25).value);
      const rate = n(L.getCell(r, 26).value);
      if (item && rate != null) rates[item] = rate;
    }
    await saveSetting("pieceRates", rates);
    report.Settings = "Dropdown lists, shop info, piece rates and fabric codes updated";
  }

  const I = ws("Incentive");
  if (I && mode === "first") {
    const slabs = [5, 6, 7, 8]
      .map((r) => ({ from: n(I.getCell(r, 2).value), to: n(I.getCell(r, 3).value), rate: n(I.getCell(r, 4).value) }))
      .filter((s): s is { from: number; to: number; rate: number } => s.from != null && s.to != null && s.rate != null);
    if (slabs.length) await saveSetting("slabs", slabs);
  }

  /* ── Staff (merged by name, logins kept) ── */
  {
    let added = 0,
      updated = 0,
      unchangedStaff = 0,
      maxCode = 0;
    for (const r of rows(ws("Staff"), [2])) {
      const code = str(r.getCell(1).value);
      const name = str(r.getCell(2).value)!;
      const values = {
        role: str(r.getCell(3).value),
        phone: str(r.getCell(4).value),
        joinDate: d(r.getCell(5).value),
        payType: str(r.getCell(6).value),
        monthlySalary: n(r.getCell(7).value),
        pieceRate: n(r.getCell(8).value),
        incentive: yes(r.getCell(9).value),
        ownIncentivePct: n(r.getCell(10).value),
        status: str(r.getCell(11).value) === "Left" ? "Left" : "Active",
        remarks: str(r.getCell(12).value),
      };
      const m = code?.match(/(\d+)/);
      if (m) maxCode = Math.max(maxCode, Number(m[1]));
      const [existing] = await db.select().from(schema.staff).where(eq(schema.staff.name, name));
      if (existing) {
        const changed = (Object.keys(values) as (keyof typeof values)[]).some((k) => String(values[k] ?? "") !== String(existing[k] ?? ""));
        if (changed) {
          await db.update(schema.staff).set(values).where(eq(schema.staff.id, existing.id));
          updated++;
        } else unchangedStaff++;
      } else {
        const [clash] = code ? await db.select({ id: schema.staff.id }).from(schema.staff).where(eq(schema.staff.code, code)) : [];
        const finalCode = code && !clash ? code : `S${String(++maxCode).padStart(2, "0")}`;
        await db.insert(schema.staff).values({ ...values, name, code: finalCode });
        added++;
      }
    }
    await bumpCounter(db, "staff", maxCode);
    report.Staff = `${added} added, ${updated} updated, ${unchangedStaff} unchanged`;
  }

  /* ── Suppliers (skipped when the name already exists) ── */
  {
    let added = 0;
    for (const r of rows(ws("Suppliers"), [1])) {
      const fullName = str(r.getCell(1).value)!;
      const rest = [2, 3, 4, 5, 6, 7, 8].map((c) => str(r.getCell(c).value));
      if (rest.every((x) => x == null)) continue; // notes rows
      // "SMART ELECTRICALS & PLUMBING (Bavutt / Babu)" → name + other names
      const { base: name, extra } = splitSupplierName(fullName);
      const [exists] = await db.select({ id: schema.suppliers.id }).from(schema.suppliers).where(sql`lower(${schema.suppliers.name}) in (lower(${name}), lower(${fullName}))`);
      if (exists) continue;
      const paidCell = r.getCell(9).value;
      const dueCell = r.getCell(10).value;
      const manual =
        paidCell && typeof paidCell !== "object" ? `Paid so far (Excel): ₹${n(paidCell)}; Balance due (Excel): ₹${n(dueCell) ?? 0}. ` : "";
      await db.insert(schema.suppliers).values({
        name,
        type: rest[0],
        place: rest[1],
        phone: rest[2],
        upi: rest[3],
        bank: rest[4],
        gstNo: rest[5],
        supplies: rest[6],
        aliases: extra.length ? extra.join(", ") : null,
        notes: (manual + (str(r.getCell(12).value) ?? "")).trim() || null,
      });
      added++;
    }
    report.Suppliers = `${added} added`;
  }

  /* ── Payments on account (money paid later for goods taken on credit) ── */
  {
    const sheet = wb.worksheets.find((w) => /payments?\s*(on|to)?\s*(account|a\s*\/\s*c)/i.test(w.name));
    const [existingCount] = await db.select({ c: sql<number>`count(*)`.mapWith(Number) }).from(schema.supplierPayments);
    if (!sheet) report["Payments on Account"] = "sheet not found in this file — add the supplier payments with Suppliers → Pay supplier";
    else if (mode === "first" && existingCount.c > 0) report["Payments on Account"] = "skipped (supplier payments already exist — use Merge mode)";
    else {
      const all = await db.select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers);
      const norm = (x: string) => x.toLowerCase().replace(/&/g, "and").replace(/[^a-z0-9]/g, "");
      const idCol = headerCol(sheet, ENTRY_ID);
      const today = new Date().toISOString().slice(0, 10);
      const incoming = [];
      for (const r of rows(sheet, [2, 3])) {
        const name = str(r.getCell(2).value)!;
        const amount = n(r.getCell(3).value);
        if (amount == null || /^total$/i.test(name)) continue;
        const key = norm(name);
        let sup = all.find((x) => norm(x.name) === key) ?? all.find((x) => norm(x.name).includes(key) || key.includes(norm(x.name)));
        if (!sup) {
          [sup] = await db.insert(schema.suppliers).values({ name }).returning({ id: schema.suppliers.id, name: schema.suppliers.name });
          all.push(sup);
        }
        const date = d(r.getCell(1).value);
        const note = [str(r.getCell(6).value), date ? null : "(date not filled in Excel — set to import day)"].filter(Boolean).join(" ") || null;
        incoming.push({
          key: `${date ?? "nodate"}|${sup.id}|${keyAmount(amount)}`,
          loose: date ? `${date}|${sup.id}` : undefined,
          entryId: idCol ? str(r.getCell(idCol).value) : null,
          values: { supplierId: sup.id, ...(date ? { date } : {}), amount, mode: str(r.getCell(4).value) ?? "Cash", ref: str(r.getCell(5).value), note } as Record<string, unknown>,
          hasDate: !!date,
        });
      }
      const existing = (await db.select().from(schema.supplierPayments)).map((e) => ({
        id: e.id,
        entryId: e.entryId,
        key: `${e.date}|${e.supplierId}|${keyAmount(e.amount)}`,
        loose: `${e.date}|${e.supplierId}`,
        values: e as unknown as Record<string, unknown>,
      }));
      const stats = await mergeRows({
        incoming,
        existing,
        compare: ["date", "amount", "mode", "ref", "note"],
        skip: await deletedKeys(db, "supplier_payment"),
        insert: async (v, entryId) => {
          await db.insert(schema.supplierPayments).values({ ...(v as object), date: (v.date as string) ?? today, paidBy: null, entryId } as typeof schema.supplierPayments.$inferInsert);
        },
        update: async (id, v, entryId) => {
          await db.update(schema.supplierPayments).set({ ...(v as object), entryId }).where(eq(schema.supplierPayments.id, id));
        },
        // rows with no date in Excel were stored with the import day: match them by supplier + amount + that note
        fallback: (row, free) =>
          row.key.startsWith("nodate|")
            ? (free.find((e) => e.values.supplierId === row.values.supplierId && keyAmount(e.values.amount) === keyAmount(row.values.amount) && /date not filled/i.test(String(e.values.note ?? "")))?.id ?? null)
            : null,
      });
      report["Payments on Account"] = statLine(stats);
    }
  }

  /* ── Setup expenses ── */
  {
    const sheet = ws("Setup Expenses");
    const idCol = headerCol(sheet, ENTRY_ID);
    const parsed = rows(sheet, [1, 2])
      .map((r) => ({
        entryId: idCol ? str(r.getCell(idCol).value) : null,
        values: {
          date: d(r.getCell(1).value),
          category: str(r.getCell(2).value)!,
          description: str(r.getCell(3).value),
          paidTo: str(r.getCell(4).value),
          paidBy: str(r.getCell(5).value) ?? "Business Account",
          amount: n(r.getCell(6).value),
          mode: str(r.getCell(7).value),
          billNo: str(r.getCell(8).value),
          hasBill: yes(r.getCell(9).value),
          remarks: str(r.getCell(10).value),
        },
      }))
      .filter((x) => !!x.values.date && x.values.amount != null);
    const setupKey = (v: { date: unknown; paidTo: unknown; amount: unknown }) => `${v.date}|${keyText(v.paidTo)}|${keyAmount(v.amount)}`;
    if (mode === "first") {
      if (await isEmpty(db, schema.setupExpenses)) {
        const keys = new Map<string, number>();
        const list = parsed.map((x) => {
          const k = setupKey(x.values);
          const occ = (keys.get(k) ?? 0) + 1;
          keys.set(k, occ);
          return { ...(x.values as typeof x.values & { date: string; amount: number }), entryId: x.entryId ? `id:${keyText(x.entryId)}` : `${k}#${occ}` };
        });
        if (list.length) await db.insert(schema.setupExpenses).values(list);
        report["Setup Expenses"] = `${list.length} imported`;
      } else report["Setup Expenses"] = "skipped (already has data — use Merge mode)";
    } else {
      const setupLoose = (v: { date: unknown; paidTo: unknown }) => `${v.date}|${keyText(v.paidTo)}`;
      const existing = (await db.select().from(schema.setupExpenses)).map((e) => ({ id: e.id, entryId: e.entryId, key: setupKey(e), loose: setupLoose(e), values: e as unknown as Record<string, unknown> }));
      const stats = await mergeRows({
        incoming: parsed.map((x) => ({ key: setupKey(x.values), loose: setupLoose(x.values), entryId: x.entryId, values: x.values as Record<string, unknown> })),
        existing,
        compare: ["date", "paidTo", "amount", "category", "description", "paidBy", "mode", "billNo", "hasBill", "remarks"],
        skip: await deletedKeys(db, "setup_expense"),
        insert: async (v, entryId) => {
          await db.insert(schema.setupExpenses).values({ ...(v as object), entryId } as typeof schema.setupExpenses.$inferInsert);
        },
        update: async (id, v, entryId) => {
          await db.update(schema.setupExpenses).set({ ...(v as object), entryId }).where(eq(schema.setupExpenses.id, id));
        },
      });
      report["Setup Expenses"] = statLine(stats);
    }
  }

  /* ── Opening stock & assets ── */
  {
    const parsed = rows(ws("Opening Stock"), [2, 3]).map((r) => ({
      assetType: str(r.getCell(2).value)!,
      description: str(r.getCell(3).value)!,
      qty: n(r.getCell(4).value) ?? 0,
      unitValue: n(r.getCell(5).value) ?? 0,
      ownedBy: str(r.getCell(7).value) ?? "Business Account",
      condition: str(r.getCell(8).value),
      valuationDate: d(r.getCell(9).value),
      remarks: str(r.getCell(10).value),
    }));
    if (await isEmpty(db, schema.openingStock)) {
      if (parsed.length) await db.insert(schema.openingStock).values(parsed);
      report["Opening Stock"] = `${parsed.length} imported`;
    } else if (mode === "merge") {
      // Key: Item + Owned By + Value. If only the value changed, a single row with the same Item + Owned By is updated.
      const loose = (v: { description: unknown; ownedBy: unknown }) => `${keyText(v.description)}|${keyText(v.ownedBy)}`;
      const existing = (await db.select().from(schema.openingStock)).map((e) => ({ id: e.id, entryId: null, key: openingStockKey(e), loose: loose(e), values: e as unknown as Record<string, unknown> }));
      const stats = await mergeRows({
        incoming: parsed.map((v) => ({ key: openingStockKey(v), loose: loose(v), entryId: null, values: v as Record<string, unknown> })),
        existing,
        compare: ["assetType", "description", "qty", "unitValue", "ownedBy", "condition", "valuationDate", "remarks"],
        skip: await deletedKeys(db, "opening_stock"),
        insert: async (v) => {
          await db.insert(schema.openingStock).values(v as typeof schema.openingStock.$inferInsert);
        },
        update: async (id, v) => {
          await db.update(schema.openingStock).set({ ...(v as object), updatedAt: new Date() }).where(eq(schema.openingStock.id, id));
        },
        fallback: (row, free) => {
          const c = free.filter((e) => loose(e.values as { description: unknown; ownedBy: unknown }) === loose(row.values as { description: unknown; ownedBy: unknown }));
          return c.length === 1 ? c[0].id : null;
        },
      });
      report["Opening Stock"] = statLine(stats);
    } else report["Opening Stock"] = "skipped (already has data — use Merge mode)";
  }

  /* ── Customers ── */
  if (await isEmpty(db, schema.customers)) {
    let max = 0;
    const list = rows(ws("Customers"), [2]).map((r, i) => {
      const code = str(r.getCell(1).value) ?? `C-${String(i + 1).padStart(4, "0")}`;
      const m = code.match(/(\d+)/);
      if (m) max = Math.max(max, Number(m[1]));
      return {
        code,
        name: str(r.getCell(2).value)!,
        phone: intlOrAsTyped(str(r.getCell(3).value)),
        place: str(r.getCell(4).value),
        type: str(r.getCell(5).value),
        firstVisit: d(r.getCell(6).value),
        remarks: str(r.getCell(7).value),
      };
    });
    if (list.length) await db.insert(schema.customers).values(list);
    await bumpCounter(db, "C", Math.max(max, list.length));
    report.Customers = `${list.length} imported`;
  } else report.Customers = mode === "merge" ? "not merged (only filled when empty)" : "skipped (already has data)";

  /* ── Fabric stock ── */
  {
    const comps = (await getSettings()).compositions;
    const mrpPct = (await getSettings()).shop.mrpMarkupPct ?? 20;
    const supplierOf = (remarks: unknown) => String(remarks ?? "").match(/Supplier:\s*([^·]+)/)?.[1]?.trim() ?? "";
    // Columns are found by their heading (row 2), so both layouts read right: the Daily Operations Book and this
    // ERP's own "Fabric Stock" export (no Supplier column, Total Cost after Cost / Mtr, Sold / Balance after Sale Rate).
    // Reading the export by the Book's column numbers put Cost / Mtr into Bought and Total Cost into the cost.
    const fs = ws("Fabric Stock");
    const at = fabricColumns(fs);
    const cell = (r: ExcelJS.Row, col: number | null) => (col ? r.getCell(col).value : null);
    const parsed = rows(fs, [at.brand ?? 3]).map((r) => {
      const composition = str(cell(r, at.composition)) ?? "Other";
      const supplier = str(cell(r, at.supplier));
      return {
        code: str(cell(r, at.code)),
        prefix: comps.find((c) => c.name === composition)?.prefix ?? "OTH",
        supplier: supplier ?? "",
        values: {
          barcode: str(cell(r, at.barcode)),
          brand: str(cell(r, at.brand))!,
          type: str(cell(r, at.type)),
          shade: str(cell(r, at.shade)),
          purchaseDate: d(cell(r, at.purchaseDate)),
          purchaseMtr: n(cell(r, at.purchaseMtr)) ?? 0,
          costPerMtr: n(cell(r, at.costPerMtr)) ?? 0,
          saleRate: n(cell(r, at.saleRate)) ?? 0,
          remarks: [supplier && `Supplier: ${supplier}`, str(cell(r, at.remarks))].filter(Boolean).join(" · ") || null,
          composition,
          colourFamily: str(cell(r, at.colourFamily)),
          unit: parseUnit(cell(r, at.unit)),
          collection: str(cell(r, at.collection)),
          ...(() => {
            const typed = n(cell(r, at.mrp));
            const sale = n(cell(r, at.saleRate)) ?? 0;
            const mrp = typed && typed > 0 ? typed : autoMrp(sale, mrpPct);
            return { mrp, mrpSource: typed && typed > 0 ? "hand" : mrp != null ? "auto" : null };
          })(),
        },
      };
    });
    const bumpCodes = async (codes: string[]) => {
      const per: Record<string, number> = {};
      for (const c of codes) {
        const m = c.match(/^([A-Z]+)-(\d+)$/);
        if (m) per[m[1]] = Math.max(per[m[1]] ?? 0, Number(m[2]));
      }
      for (const [p, v] of Object.entries(per)) await bumpCounter(db, `fabric:${p}`, v);
    };
    const wasEmpty = await isEmpty(db, schema.fabrics);
    if (wasEmpty) {
      const perPrefix: Record<string, number> = {};
      for (const x of parsed) {
        const m = x.code?.match(/^([A-Z]+)-(\d+)$/);
        if (m) perPrefix[m[1]] = Math.max(perPrefix[m[1]] ?? 0, Number(m[2]));
      }
      const list = parsed.map((x) => {
        let code = x.code;
        if (!code) {
          perPrefix[x.prefix] = (perPrefix[x.prefix] ?? 0) + 1;
          code = `${x.prefix}-${String(perPrefix[x.prefix]).padStart(3, "0")}`;
        }
        return { ...x.values, code };
      });
      if (list.length) await db.insert(schema.fabrics).values(list);
      for (const [p, v] of Object.entries(perPrefix)) await bumpCounter(db, `fabric:${p}`, v);
      report["Fabric Stock"] = `${list.length} imported`;
    } else if (mode === "merge") {
      // Key: Code (unique). Rows without a code fall back to Quality + Colour + Supplier.
      const qKey = (brand: unknown, shade: unknown, supplier: unknown) => `q:${keyText(brand)}|${keyText(shade)}|${keyText(supplier)}`;
      await bumpCodes(parsed.map((x) => x.code ?? "").filter(Boolean)); // new Excel codes never clash with codes the ERP hands out
      const existing = (await db.select().from(schema.fabrics)).map((e) => ({
        id: e.id,
        entryId: null,
        key: `code:${keyText(e.code)}`,
        values: { ...e, q: qKey(e.brand, e.shade, supplierOf(e.remarks)) } as unknown as Record<string, unknown>,
      }));
      // Fabrics with Add stock / Adjust stock entries (first-entry snapshot taken) — empty before that migration
      const movedFabrics = new Set<number>(
        (await features()).stock ? (await db.select({ id: fabricsExt.id }).from(fabricsExt).where(isNotNull(fabricsExt.openingMtr))).map((r) => r.id) : [],
      );
      const prefixOf = new Map(parsed.map((x) => [x.values, x.prefix]));
      const codeOf = new Map(parsed.map((x) => [x.values, x.code]));
      const stats = await mergeRows({
        incoming: parsed.map((x) => ({ key: x.code ? `code:${keyText(x.code)}` : qKey(x.values.brand, x.values.shade, x.supplier), entryId: null, values: x.values as Record<string, unknown> })),
        existing,
        compare: ["barcode", "brand", "type", "shade", "purchaseDate", "purchaseMtr", "costPerMtr", "saleRate", "remarks", "composition", "colourFamily"],
        skip: await deletedKeys(db, "fabric"),
        fallback: (row, free) => {
          if (!row.key.startsWith("q:")) return null;
          const c = free.filter((e) => e.values.q === row.key);
          return c.length === 1 ? c[0].id : null;
        },
        insert: async (v) => {
          let code = codeOf.get(v as never) ?? null;
          if (!code) {
            const prefix = prefixOf.get(v as never) ?? "OTH";
            code = `${prefix}-${String(await nextNumber(db, `fabric:${prefix}`)).padStart(3, "0")}`;
          }
          await db.insert(schema.fabrics).values({ ...(v as object), code } as typeof schema.fabrics.$inferInsert);
        },
        update: async (id, v) => {
          // Fabrics with Add stock / Adjust stock entries: the ERP owns Bought and the (weighted average) cost now —
          // a re-import of the old sheet must not put the first-entry figures back
          const moved = movedFabrics.has(id);
          // …and never the unit of an existing item — its bills and stock entries are in that unit
          // …and its MRP and collection stay as the ERP has them
          const { purchaseMtr, costPerMtr, unit: _unit, mrp: _mrp, mrpSource: _src, collection: _col, ...other } = v as Record<string, unknown>;
          void _unit, void _mrp, void _src, void _col;
          await db
            .update(schema.fabrics)
            .set({ ...other, ...(moved ? {} : { purchaseMtr, costPerMtr }), updatedAt: new Date() } as never)
            .where(eq(schema.fabrics.id, id));
        },
      });
      report["Fabric Stock"] = statLine(stats);
    } else report["Fabric Stock"] = "skipped (already has data — use Merge mode)";

    // Item descriptions (website): the texts in the file are put back. A blank cell, or an older backup without them,
    // never takes a text away.
    if (wasEmpty || mode === "merge") {
      const t = schema.fabricDescriptions;
      const have = new Map((await db.select().from(t)).map((r) => [r.key, r.description]));
      let saved = 0;
      for (const r of rows(ws("Item Descriptions"), [1, 2])) {
        const brand = str(r.getCell(1).value)!;
        const description = cleanDescription(str(r.getCell(2).value))!;
        const key = qualityKey(brand);
        if (have.get(key) === description) continue;
        await db.insert(t).values({ key, brand, description }).onConflictDoUpdate({ target: t.key, set: { description, updatedAt: new Date() } });
        have.set(key, description);
        saved++;
      }
      for (const r of at.ownDescription ? rows(fs, [at.code ?? 1, at.ownDescription]) : []) {
        const text = cleanDescription(str(cell(r, at.ownDescription)))!;
        const done = await db
          .update(schema.fabrics)
          .set({ itemDescription: text })
          .where(and(eq(schema.fabrics.code, str(cell(r, at.code))!), sql`${schema.fabrics.itemDescription} is distinct from ${text}`))
          .returning({ id: schema.fabrics.id });
        saved += done.length;
      }
      if (ws("Item Descriptions")) report["Item Descriptions"] = `${saved} saved`;
    }
  }

  /* ── Cash book (manual entries) ── */
  {
    const sheet = ws("Cash Book");
    const idCol = headerCol(sheet, ENTRY_ID);
    const parsed = rows(sheet, [1, 2])
      .map((r) => ({
        entryId: idCol ? str(r.getCell(idCol).value) : null,
        values: {
          date: d(r.getCell(1).value),
          particulars: str(r.getCell(2).value)!,
          category: str(r.getCell(3).value) ?? "Other Expense",
          amountIn: n(r.getCell(4).value) ?? 0,
          amountOut: n(r.getCell(5).value) ?? 0,
          mode: str(r.getCell(6).value) ?? "Cash",
          remarks: str(r.getCell(8).value),
          partner: str(r.getCell(9).value),
        },
      }))
      .filter((x) => !!x.values.date);
    const cashKey = (v: { date: unknown; particulars: unknown; amountIn: unknown; amountOut: unknown }) =>
      `${v.date}|${keyText(v.particulars)}|${keyAmount(v.amountIn)}|${keyAmount(v.amountOut)}`;
    if (mode === "first") {
      if (await isEmpty(db, schema.cashBook)) {
        const list = parsed.map((x) => x.values as typeof x.values & { date: string });
        if (list.length) await db.insert(schema.cashBook).values(list);
        report["Cash Book"] = `${list.length} imported`;
      } else report["Cash Book"] = "skipped (already has entries — use Merge mode)";
    } else {
      // only hand-entered rows take part; automatic entries (bills, payments …) are never touched
      const existing = (await db.select().from(schema.cashBook).where(isNull(schema.cashBook.source))).map((e) => ({
        id: e.id,
        entryId: e.entryId,
        key: cashKey(e),
        loose: `${e.date}|${keyText(e.particulars)}`,
        values: e as unknown as Record<string, unknown>,
      }));
      const stats = await mergeRows({
        incoming: parsed.map((x) => ({ key: cashKey(x.values), loose: `${x.values.date}|${keyText(x.values.particulars)}`, entryId: x.entryId, values: x.values as Record<string, unknown> })),
        existing,
        compare: ["date", "particulars", "amountIn", "amountOut", "category", "mode", "remarks", "partner"],
        skip: await deletedKeys(db, "cash_book"),
        insert: async (v, entryId) => {
          await db.insert(schema.cashBook).values({ ...(v as object), entryId } as typeof schema.cashBook.$inferInsert);
        },
        update: async (id, v, entryId) => {
          await db.update(schema.cashBook).set({ ...(v as object), entryId }).where(eq(schema.cashBook.id, id));
        },
      });
      report["Cash Book"] = statLine(stats);
    }
  }

  /* ── Purchases ── */
  {
    const sheet = ws("Purchases");
    const idCol = headerCol(sheet, ENTRY_ID);
    const parsed = [];
    for (const r of rows(sheet, [1, 2])) {
      const date = d(r.getCell(1).value);
      if (!date) continue;
      const supplierName = str(r.getCell(2).value)!;
      let [sup] = await db.select({ id: schema.suppliers.id }).from(schema.suppliers).where(sql`lower(${schema.suppliers.name}) = lower(${supplierName})`);
      if (!sup) [sup] = await db.insert(schema.suppliers).values({ name: supplierName }).returning({ id: schema.suppliers.id });
      const qty = n(r.getCell(5).value) ?? 0;
      const rate = n(r.getCell(6).value) ?? 0;
      const taxable = Math.round(qty * rate * 100) / 100;
      const gstRaw = n(r.getCell(8).value) ?? 0;
      const gstPct = gstRaw > 1 ? gstRaw : gstRaw * 100;
      const gstAmount = Math.round(((taxable * gstPct) / 100) * 100) / 100;
      parsed.push({
        entryId: idCol ? str(r.getCell(idCol).value) : null,
        values: {
          date,
          supplierId: sup.id,
          invoiceNo: str(r.getCell(3).value),
          description: str(r.getCell(4).value),
          qty,
          rate,
          taxable,
          gstPct,
          gstAmount,
          total: Math.round((taxable + gstAmount) * 100) / 100,
          paid: n(r.getCell(11).value) ?? 0,
          remarks: str(r.getCell(13).value),
        },
      });
    }
    const purchaseKey = (v: { date: unknown; supplierId: unknown; total: unknown }) => `${v.date}|${v.supplierId}|${keyAmount(v.total)}`;
    if (mode === "first") {
      if (await isEmpty(db, schema.purchases)) {
        const list = parsed.map((x) => x.values);
        if (list.length) await db.insert(schema.purchases).values(list);
        report.Purchases = `${list.length} imported`;
      } else report.Purchases = "skipped (already has data — use Merge mode)";
    } else {
      const purchaseLoose = (v: { date: unknown; supplierId: unknown; invoiceNo: unknown }) => `${v.date}|${v.supplierId}|${keyText(v.invoiceNo)}`;
      const existing = (await db.select().from(schema.purchases)).map((e) => ({ id: e.id, entryId: e.entryId, key: purchaseKey(e), loose: purchaseLoose(e), values: e as unknown as Record<string, unknown> }));
      const stats = await mergeRows({
        incoming: parsed.map((x) => ({ key: purchaseKey(x.values), loose: purchaseLoose(x.values), entryId: x.entryId, values: x.values as Record<string, unknown> })),
        existing,
        compare: ["date", "invoiceNo", "description", "qty", "rate", "taxable", "gstPct", "gstAmount", "total", "paid", "remarks"],
        skip: await deletedKeys(db, "purchase"),
        insert: async (v, entryId) => {
          await db.insert(schema.purchases).values({ ...(v as object), entryId } as typeof schema.purchases.$inferInsert);
        },
        update: async (id, v, entryId) => {
          await db.update(schema.purchases).set({ ...(v as object), entryId }).where(eq(schema.purchases.id, id));
        },
      });
      report.Purchases = statLine(stats);
    }
  }

  /* ── Link setup expenses to suppliers by "Paid to" (and tidy old bracket names) ── */
  const tidied = await tidySupplierNames(db);
  const { linked, unlinked } = await linkSetupExpenses(db);
  report["Supplier links"] = `${linked} setup expenses linked to suppliers${unlinked ? `, ${unlinked} without a matching supplier` : ""}${tidied ? `, ${tidied} names tidied` : ""}`;

  return report;
}

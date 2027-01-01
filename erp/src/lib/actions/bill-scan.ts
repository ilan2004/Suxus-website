"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { requireUser, type Session } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { postCash } from "@/lib/cashbook";
import { getSetting } from "@/lib/settings";
import { nextNumber, pad } from "@/lib/numbering";
import { round2 } from "@/lib/utils";
import { BILL_MODEL, BillScanError, readBill, type ScannedBill } from "@/lib/bill-scan";
import { BILL_PATH_RE, billMime, isOurPhotoUrl, readFile } from "@/lib/storage";
import { correctStock, receiveStock } from "@/lib/stock-core";
import { autoMrp } from "@/lib/mrp";
import { BILL_TOLERANCE, SHORT_CREDIT, billDifferences } from "@/lib/bill-check";
import { fail, ok, optId, optText, reqDate, zodError, type Result } from "./util";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tx = any;
const S = schema;
const TOLERANCE = BILL_TOLERANCE;

const FRIENDLY: Record<string, string> = {
  config: "Bill reading is not set up (the AI key is missing or not allowed). Enter the bill by hand.",
  timeout: "The bill took too long to read. Try again, or enter it by hand.",
  busy: "The AI service is busy. Try again in a minute, or enter the bill by hand.",
  api: "The bill could not be read. Try again, or enter it by hand.",
  unreadable: "The bill could not be read clearly. Take a sharper photo in good light, or enter it by hand.",
};

/** This month's bill-reading cost (₹), apart from the try-on budget. */
async function monthCostUsd() {
  const db = await getDb();
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  const [r] = await db
    .select({ usd: sql<number>`coalesce(sum(${S.billScans.costUsd}), 0)`.mapWith(Number) })
    .from(S.billScans)
    .where(sql`${S.billScans.createdAt} >= ${start.toISOString()}`);
  return r?.usd ?? 0;
}

/** Reads the uploaded bill (its photos / PDF pages) with the AI. Saves nothing but the scan log. Owner / Partner. */
export async function scanBill(paths: string[]): Promise<Result<{ scanId: number; bill: ScannedBill; costUsd: number; monthUsd: number }>> {
  const user = await requireUser({ can: "delete" });
  if (!paths.length || paths.length > 8 || paths.some((p) => !BILL_PATH_RE.test(p))) return fail("Add 1–8 photos or a PDF of the bill");
  const files: { data: Buffer; mime: string }[] = [];
  for (const p of paths) {
    const f = await readFile(p);
    if (!f) return fail("A bill photo was not found — add it again");
    files.push({ data: Buffer.from(f.data), mime: billMime(p) });
  }
  const db = await getDb();
  const log = async (v: { ok: boolean; error?: string; costUsd?: number; tokens?: { input: number | null; output: number | null }; result?: unknown }) => {
    const [row] = await db
      .insert(S.billScans)
      .values({ createdBy: user.name, files: paths, model: BILL_MODEL, ok: v.ok, error: v.error ?? null, costUsd: v.costUsd ?? 0, inputTokens: v.tokens?.input ?? null, outputTokens: v.tokens?.output ?? null, result: (v.result ?? null) as never })
      .returning({ id: S.billScans.id });
    return row.id as number;
  };
  try {
    const r = await readBill(files);
    const scanId = await log({ ok: true, costUsd: r.costUsd, tokens: r.tokens, result: r.raw });
    console.log(`[bill-scan] ok model=${BILL_MODEL} files=${paths.length} items=${r.bill.items.length} unclear=${r.bill.unclear.length} costUsd=${r.costUsd}`);
    return ok({ scanId, bill: r.bill, costUsd: r.costUsd, monthUsd: await monthCostUsd() });
  } catch (e) {
    const code = e instanceof BillScanError ? e.code : "api";
    const extra = e as { costUsd?: number; tokens?: { input: number | null; output: number | null } };
    await log({ ok: false, error: `${code}: ${(e as Error).message}`.slice(0, 500), costUsd: extra.costUsd, tokens: extra.tokens });
    console.error(`[bill-scan] failed ${code}: ${(e as Error).message.slice(0, 300)}`);
    return fail(FRIENDLY[code] ?? FRIENDLY.api);
  }
}

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/[^a-z0-9]/g, "").replace(/^0+(?=\d)/, "");

export type DuplicateBill = { id: number; invoiceNo: string | null; date: string; total: number; supplier: string | null; stockAdded: boolean; reason: string };

/**
 * The same bill already in Purchases: same supplier and bill no., or same supplier, date and total.
 * stockAdded = that purchase already has stock from a bill (Scan bill) — its stock must not be added twice.
 */
async function duplicateOf(db: Tx, d: { supplierId: number | null; billNo: string | null; date: string | null; total: number | null }, exceptId?: number): Promise<DuplicateBill | null> {
  if (!d.supplierId) return null;
  const all = await db
    .select({ id: S.purchases.id, invoiceNo: S.purchases.invoiceNo, date: S.purchases.date, total: S.purchases.total, supplier: S.suppliers.name })
    .from(S.purchases)
    .leftJoin(S.suppliers, eq(S.suppliers.id, S.purchases.supplierId))
    .where(eq(S.purchases.supplierId, d.supplierId));
  const rows = all.filter((r: { id: number }) => r.id !== exceptId);
  const no = norm(d.billNo);
  const hit =
    (no ? rows.find((r: { invoiceNo: string | null }) => norm(r.invoiceNo) === no) : null) ??
    // same date and total counts only when a bill no. is missing on one side (two numbered bills that differ are two bills)
    (d.date && d.total != null
      ? rows.find((r: { date: string; total: number; invoiceNo: string | null }) => r.date === d.date && Math.abs(r.total - d.total!) <= TOLERANCE && (!no || !norm(r.invoiceNo)))
      : null);
  if (!hit) return null;
  const [l] = await db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(S.purchaseLines).where(eq(S.purchaseLines.purchaseId, hit.id));
  const reason = no && norm(hit.invoiceNo) === no ? `same supplier and bill no. ${hit.invoiceNo}` : `same supplier, date and total`;
  return { id: hit.id, invoiceNo: hit.invoiceNo, date: hit.date, total: hit.total, supplier: hit.supplier, stockAdded: l.n > 0, reason };
}

/** Is this bill already in Purchases? (checked while reviewing, and again on Save) */
export async function findDuplicateBill(d: { supplierId: number | null; billNo: string | null; date: string | null; total: number | null }, exceptId?: number): Promise<Result<DuplicateBill | null>> {
  await requireUser({ can: "delete" });
  return ok(await duplicateOf(await getDb(), d, exceptId));
}

/** Barcodes already on other items (for the warning on each item). */
export async function barcodeOwner(code: string): Promise<Result<{ id: number; code: string; name: string } | null>> {
  await requireUser({ can: "delete" });
  const c = code.trim();
  if (!c) return ok(null);
  const db = await getDb();
  const [f] = await db
    .select({ id: S.fabrics.id, code: S.fabrics.code, brand: S.fabrics.brand, shade: S.fabrics.shade })
    .from(S.fabrics)
    .where(sql`lower(${S.fabrics.barcode}) = ${c.toLowerCase()} or lower(${S.fabrics.code}) = ${c.toLowerCase()}`);
  return ok(f ? { id: f.id, code: f.code, name: [f.brand, f.shade].filter(Boolean).join(" · ") } : null);
}

/* ───── Save ───── */

const money2 = z.coerce.number<number>().finite();
const NewItem = z.object({
  brand: z.string().trim().min(1, "Name / quality of the new item is required"),
  composition: z.string().trim().min(1, "Composition is required for a new item"),
  shade: optText,
  type: optText,
  saleRate: z.coerce.number<number>().min(0),
  /** cloth sold in pieces: the length of one piece (m) */
  pieceMtr: z.coerce.number<number>().positive().max(100).nullable().optional(),
  /** kept on the item; without it: "Bill …" */
  remarks: optText,
});
const Photo = z.object({ url: z.string(), thumb: z.string(), original: z.string().nullable().optional() });
const Target = z.object({
  lineNo: z.number().int().min(1),
  qty: z.coerce.number<number>().positive("Enter the quantity of every item"),
  /** existing item, or newItem */
  fabricId: optId,
  newItem: NewItem.nullable().optional(),
  barcode: optText,
  /** photos of the item taken while checking the bill (added to the item, up to 4 in all) */
  photos: z.array(Photo).max(4).optional(),
  /** what the main photo / scan measured (scale card or scanner DPI): fills the item's empty pattern details */
  measure: z
    .object({
      pattern: z.enum(["Check", "Stripe"]).nullable().optional(),
      patternMm: z.coerce.number<number>().positive().max(1000).nullable().optional(),
      dominantHex: z.string().regex(/^#[0-9a-fA-F]{6}$/).nullable().optional(),
      secondaryHexes: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).max(2).optional(),
    })
    .nullable()
    .optional(),
});
const Line = z.object({
  lineNo: z.number().int().min(1),
  name: z.string().trim().min(1, "Every bill line needs a name"),
  qty: z.coerce.number<number>().positive("Every bill line needs a quantity"),
  unit: z.enum(["metre", "piece"]),
  rate: z.coerce.number<number>().min(0),
  amount: z.coerce.number<number>().min(0),
  /** the supplier's MRP per unit, when the bill gives one */
  mrp: z.coerce.number<number>().positive().nullable().optional(),
  /** billed but not received: stock gets qty − short; its value (with GST) is a Short credit the supplier owes */
  short: z.coerce.number<number>().min(0).default(0),
});
const SaveInput = z.object({
  scanId: z.number().int().optional().nullable(),
  files: z.array(z.string()).max(8),
  supplierId: optId,
  supplierName: optText,
  supplierGstin: optText,
  supplierPhone: optText,
  billNo: optText,
  date: reqDate,
  lines: z.array(Line).min(1, "Add at least one item"),
  targets: z.array(Target).min(1),
  discount: money2.default(0),
  freight: money2.default(0),
  gst: money2.default(0),
  roundOff: money2.default(0),
  total: z.coerce.number<number>().min(0),
  /** the owner saw the red difference and saves anyway */
  differenceConfirmed: z.boolean().default(false),
  /** the bill's line amounts already include GST (checked as qty × rate + GST; GST not added again to the total) */
  amountsIncludeGst: z.boolean().default(false),
  paid: z.coerce.number<number>().min(0).default(0),
  paidMode: z.string().default("Cash"),
  /** a duplicate bill: add only its stock to this existing purchase */
  addToPurchaseId: optId,
});
export type SaveScannedBill = z.input<typeof SaveInput>;
type Bill = z.output<typeof SaveInput>;
type BillTarget = z.output<typeof Target>;
type BillLine = z.output<typeof Line>;

/** Checks before any write: figures agree (or confirmed), every line goes into stock in full, photos and barcodes ok. */
function problemOf(d: Bill) {
  if (d.files.some((p) => !BILL_PATH_RE.test(p))) return "Bill photo link not recognised — add the photo again";
  const diff = billDifferences(d);
  if (!diff.ok && !d.differenceConfirmed)
    return diff.lineErrors.length ? `Line ${diff.lineErrors.join(", ")}: qty × rate does not match the amount — fix it or confirm the difference` : `Items + GST + charges = ₹${diff.sum}, the bill says ₹${d.total} — fix it or confirm the difference`;
  for (const l of d.lines) {
    const parts = d.targets.filter((t) => t.lineNo === l.lineNo);
    if (!parts.length) return `Line ${l.lineNo} (${l.name}): choose the item it goes into`;
    if (l.short >= l.qty) return `Line ${l.lineNo} (${l.name}): short (not received) must be less than the bill quantity`;
    const got = round2(l.qty - l.short);
    const q = round2(parts.reduce((s, t) => s + t.qty, 0));
    if (Math.abs(q - got) > 0.001) return `Line ${l.lineNo} (${l.name}): the split quantities add up to ${q}, received ${got}${l.short ? ` (bill ${l.qty} − short ${l.short})` : ""}`;
    if (l.unit === "piece" && (!Number.isInteger(l.qty) || !Number.isInteger(l.short) || parts.some((t) => !Number.isInteger(t.qty)))) return `Line ${l.lineNo} (${l.name}): pieces are whole numbers`;
    if (parts.some((t) => !t.fabricId && !t.newItem)) return `Line ${l.lineNo} (${l.name}): choose an existing item or fill in the new item`;
  }
  const codes = d.targets.map((t) => t.barcode?.trim().toLowerCase()).filter((x): x is string => !!x);
  if (new Set(codes).size !== codes.length) return "The same barcode is on two items in this bill";
  if (d.targets.some((t) => t.photos?.some((ph) => !isOurPhotoUrl(ph.url) || !isOurPhotoUrl(ph.thumb) || (ph.original && !isOurPhotoUrl(ph.original))))) return "Photo link not recognised — take the photo again";
  if (d.paid > d.total) return "Paid is more than the bill total";
  return null;
}

/** Supplier: chosen, or found by GSTIN / name, or new. */
async function resolveSupplier(tx: Tx, d: Bill) {
  let supplierId = d.supplierId ?? null;
  if (!supplierId && d.supplierGstin) {
    const [s] = await tx.select({ id: S.suppliers.id }).from(S.suppliers).where(sql`upper(replace(${S.suppliers.gstNo}, ' ', '')) = ${d.supplierGstin.toUpperCase().replace(/\s/g, "")}`);
    supplierId = s?.id ?? null;
  }
  if (!supplierId && d.supplierName) {
    const [s] = await tx.select({ id: S.suppliers.id }).from(S.suppliers).where(sql`lower(${S.suppliers.name}) = ${d.supplierName.toLowerCase()}`);
    supplierId = s?.id ?? null;
  }
  if (!supplierId) {
    if (!d.supplierName) throw new Error("Choose the supplier or type its name");
    const [s] = await tx.insert(S.suppliers).values({ name: d.supplierName, type: "Fabric supplier", gstNo: d.supplierGstin ?? null, phone: d.supplierPhone ?? null }).returning({ id: S.suppliers.id });
    supplierId = s.id;
  }
  const [sup] = await tx.select({ name: S.suppliers.name }).from(S.suppliers).where(eq(S.suppliers.id, supplierId as number));
  return { supplierId: supplierId as number, supplierName: (sup?.name ?? "") as string };
}

/**
 * What the short (billed, not received) pieces / metres cost, with GST and after the bill discount: each line's share
 * of the bill per unit × short. This is what the supplier owes back.
 */
function shortCredit(d: Pick<Bill, "lines" | "discount" | "gst" | "amountsIncludeGst">) {
  const amt = (l: BillLine) => (l.amount > 0 ? l.amount : l.qty * l.rate);
  const items = d.lines.reduce((s, l) => s + amt(l), 0);
  if (!(items > 0)) return { total: 0, lines: [] as { lineNo: number; name: string; short: number; value: number }[] };
  const factor = (items - d.discount + (d.amountsIncludeGst ? 0 : d.gst)) / items;
  const lines = d.lines.filter((l) => l.short > 0 && l.qty > 0).map((l) => ({ lineNo: l.lineNo, name: l.name, short: l.short, value: round2((amt(l) / l.qty) * factor * l.short) }));
  return { total: round2(lines.reduce((s, l) => s + l.value, 0)), lines };
}

/** The bill's Short credit: one supplier "payment" (mode Short credit) that lowers what we owe — no cash moves. */
async function setShortCredit(tx: Tx, user: { name: string }, purchaseId: number, supplierId: number, d: Bill) {
  await tx.delete(S.supplierPayments).where(and(eq(S.supplierPayments.mode, SHORT_CREDIT), eq(S.supplierPayments.ref, `purchase:${purchaseId}`)));
  const c = shortCredit(d);
  if (!(c.total > 0)) return 0;
  await tx.insert(S.supplierPayments).values({
    date: d.date,
    supplierId,
    amount: c.total,
    mode: SHORT_CREDIT,
    ref: `purchase:${purchaseId}`,
    paidBy: "Business Account",
    note: `Bill ${d.billNo ?? ""} not received: ${c.lines.map((l) => `${l.name} × ${l.short} = ₹${l.value}`).join("; ")}`.replace("  ", " ").slice(0, 500),
    createdBy: user.name,
  });
  return c.total;
}

/** The purchase row of a scanned bill (one row per bill: total, GST, the rest as taxable — the books use these). */
function purchaseValues(d: Bill, supplierId: number) {
  const diff = billDifferences(d);
  const taxable = round2(d.total - d.gst);
  return {
    date: d.date,
    supplierId,
    invoiceNo: d.billNo ?? null,
    description: d.lines.map((l) => `${l.name} ${l.unit === "piece" ? `${l.qty} pcs` : `${l.qty} m`}`).join(", ").slice(0, 500),
    qty: 1,
    rate: taxable,
    taxable,
    gstPct: taxable > 0 ? Math.min(99, round2((d.gst / taxable) * 100)) : 0,
    gstAmount: round2(d.gst),
    total: round2(d.total),
    paid: round2(d.paid),
    discount: round2(d.discount),
    otherCharges: round2(d.freight),
    roundOff: round2(d.roundOff),
    billFiles: d.files,
    source: "scan",
    remarks: d.differenceConfirmed && !diff.ok ? `Saved with a confirmed difference of ₹${diff.totalDiff}` : null,
  };
}

/** A barcode may be on one item only. */
async function checkBarcode(tx: Tx, barcode: string | null, fabricId: number | null | undefined) {
  if (!barcode) return;
  const [owner] = await tx.select({ id: S.fabrics.id, code: S.fabrics.code }).from(S.fabrics).where(sql`lower(${S.fabrics.barcode}) = ${barcode.toLowerCase()} or lower(${S.fabrics.code}) = ${barcode.toLowerCase()}`);
  if (owner && owner.id !== fabricId) throw new Error(`Barcode ${barcode} is already on ${owner.code}`);
}

/**
 * An existing item for a bill line: same unit; its barcode is set when it has none.
 * `unchanged`: its quantity on this bill stays — then a piece since counted in metres (countInMetres) may stay on it.
 */
async function existingItem(tx: Tx, t: BillTarget, l: BillLine, unchanged = false) {
  const [f] = await tx.select({ id: S.fabrics.id, unit: S.fabrics.unit, barcode: S.fabrics.barcode, code: S.fabrics.code }).from(S.fabrics).where(eq(S.fabrics.id, t.fabricId!));
  if (!f) throw new Error(`Line ${t.lineNo}: that item is no longer in stock`);
  if (f.unit !== l.unit && !unchanged) throw new Error(`Line ${t.lineNo}: ${f.code} is counted in ${f.unit === "piece" ? "pieces" : "metres"}, the bill line in ${l.unit === "piece" ? "pieces" : "metres"}. If it was already on this bill, keep its quantity as it was`);
  const barcode = t.barcode?.trim() || null;
  if (barcode && !f.barcode) await tx.update(S.fabrics).set({ barcode }).where(eq(S.fabrics.id, f.id));
  // the supplier's MRP replaces an automatic one (an MRP typed by hand stays)
  if (l.mrp) await tx.update(S.fabrics).set({ mrp: round2(l.mrp), mrpSource: "supplier" }).where(sql`${S.fabrics.id} = ${f.id} and coalesce(${S.fabrics.mrpSource}, '') <> 'hand'`);
  return f.id as number;
}

/** A new item from a bill line: its first entry is the line's quantity at the bill rate. */
async function createItem(tx: Tx, user: Session, comps: { name: string; prefix: string }[], d: Bill, t: BillTarget, l: BillLine, supplierId: number, mrpPct: number) {
  const n = t.newItem!;
  // MRP: the supplier's from the bill, else automatic from the selling price
  const mrp = l.mrp ? round2(l.mrp) : autoMrp(n.saleRate, mrpPct);
  const mrpSource = l.mrp ? "supplier" : mrp != null ? "auto" : null;
  const prefix = comps.find((c) => c.name === n.composition)?.prefix ?? "OTH";
  const code = `${prefix}-${pad(await nextNumber(tx, `fabric:${prefix}`), 3)}`;
  const [f] = await tx
    .insert(S.fabrics)
    .values({ code, barcode: t.barcode?.trim() || null, unit: l.unit, brand: n.brand, shade: n.shade ?? null, type: n.type ?? null, composition: n.composition, supplierId, purchaseDate: d.date, purchaseMtr: round2(t.qty), costPerMtr: round2(l.rate), saleRate: round2(n.saleRate), mrp, mrpSource, pieceMtr: l.unit === "piece" && n.pieceMtr ? round2(n.pieceMtr) : null, active: true, remarks: n.remarks ?? (d.billNo ? `Bill ${d.billNo}` : null) })
    .returning({ id: S.fabrics.id });
  await audit(tx, user, "create", "fabric", f.id, `${code} ${n.brand} (scanned bill ${d.billNo ?? ""})`);
  return f.id as number;
}

/**
 * The pattern size and colours measured from the item's photo / scan go onto the item — only where it has nothing yet
 * (or an automatic value): anything typed by hand is never overwritten.
 */
async function applyMeasure(tx: Tx, fabricId: number, m: BillTarget["measure"]) {
  if (!m) return;
  const [f] = await tx
    .select({ pattern: S.fabrics.pattern, patternMm: S.fabrics.patternMm, src: S.fabrics.patternMmSource, hex: S.fabrics.dominantHex, colourSources: S.fabrics.colourSources })
    .from(S.fabrics)
    .where(eq(S.fabrics.id, fabricId));
  if (!f) return;
  const set: Record<string, unknown> = {};
  const pattern = f.pattern || m.pattern || null;
  if (!f.pattern && m.pattern) set.pattern = m.pattern;
  if (m.patternMm && (pattern === "Check" || pattern === "Stripe") && f.src !== "hand") (set.patternMm = m.patternMm), (set.patternMmSource = "card");
  const handColour = (f.colourSources ?? []).includes("hand");
  if (m.dominantHex && (!f.hex || !handColour)) {
    set.dominantHex = m.dominantHex.toUpperCase();
    set.secondaryHexes = (m.secondaryHexes ?? []).map((h) => h.toUpperCase());
    set.colourSources = ["auto", "auto", "auto"];
  }
  if (Object.keys(set).length) await tx.update(S.fabrics).set(set).where(eq(S.fabrics.id, fabricId));
}

/** Photos taken while checking the bill go onto the item, after the ones it has (4 at most). */
async function addPhotos(tx: Tx, fabricId: number, photos: BillTarget["photos"]) {
  if (!photos?.length) return;
  const [f] = await tx.select({ photoUrls: S.fabrics.photoUrls, thumbUrls: S.fabrics.thumbUrls, originals: S.fabrics.photoOriginalUrls }).from(S.fabrics).where(eq(S.fabrics.id, fabricId));
  const room = Math.max(0, 4 - (f.photoUrls?.length ?? 0));
  const add = photos.slice(0, room);
  if (!add.length) return;
  const photoUrls = [...(f.photoUrls ?? []), ...add.map((p) => p.url)];
  const thumbUrls = [...(f.thumbUrls ?? []), ...add.map((p) => p.thumb)];
  const originals = [...(f.originals ?? []), ...add.map((p) => p.original ?? null)];
  await tx.update(S.fabrics).set({ photoUrls, thumbUrls, photoOriginalUrls: originals, thumbnailUrl: thumbUrls[0] ?? null }).where(eq(S.fabrics.id, fabricId));
}

function refresh() {
  revalidatePath("/purchases");
  revalidatePath("/suppliers");
  revalidatePath("/fabrics", "layout");
  revalidatePath("/");
}

export async function saveScannedBill(input: SaveScannedBill): Promise<Result<{ purchaseId: number; fabricIds: number[]; newFabricIds: number[]; added: boolean }>> {
  const user = await requireUser({ can: "delete" });
  const parsed = SaveInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const d = parsed.data;
  const problem = problemOf(d);
  if (problem) return fail(problem);

  const db = await getDb();
  const comps = await getSetting("compositions");
  const mrpPct = (await getSetting("shop")).mrpMarkupPct ?? 20;
  const res = await db
    .transaction(async (tx: Tx) => {
      const { supplierId, supplierName } = await resolveSupplier(tx, d);
      // Duplicate: never a second purchase; stock of the same bill never twice
      const dup = await duplicateOf(tx, { supplierId, billNo: d.billNo ?? null, date: d.date, total: d.total });
      let purchaseId: number;
      if (d.addToPurchaseId) {
        const [p] = await tx.select({ id: S.purchases.id, billFiles: S.purchases.billFiles }).from(S.purchases).where(eq(S.purchases.id, d.addToPurchaseId));
        if (!p) throw new Error("That purchase is no longer there");
        const [{ n }] = await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(S.purchaseLines).where(eq(S.purchaseLines.purchaseId, d.addToPurchaseId));
        if (n > 0) throw new Error("The stock of this bill was already added — it cannot be added twice");
        purchaseId = d.addToPurchaseId;
        // keep the purchase's figures; only attach the bill photo if it has none
        if (!p.billFiles?.length && d.files.length) await tx.update(S.purchases).set({ billFiles: d.files }).where(eq(S.purchases.id, purchaseId));
      } else {
        if (dup) throw new Error(`This bill is already in Purchases (${dup.reason}) — use “Add stock to the existing purchase”`);
        const [row] = await tx.insert(S.purchases).values(purchaseValues(d, supplierId)).returning({ id: S.purchases.id });
        purchaseId = row.id;
        await postCash(tx, { source: "purchase", sourceId: purchaseId, date: d.date, particulars: `Purchase ${d.billNo ?? ""} · ${supplierName}`.replace("  ", " "), category: "Fabric Purchase", amountOut: round2(d.paid), mode: d.paidMode });
      }

      // Stock: each line, split into its shades / designs
      const fabricIds: number[] = [];
      const newFabricIds: number[] = [];
      const shortDone = new Set<number>();
      for (const t of d.targets) {
        const l = d.lines.find((x) => x.lineNo === t.lineNo)!;
        await checkBarcode(tx, t.barcode?.trim() || null, t.fabricId);
        let fabricId: number;
        let moveId: number | null = null;
        if (t.fabricId) {
          fabricId = await existingItem(tx, t, l);
          const m = await receiveStock(tx, user, { fabricId, metres: t.qty, rate: l.rate, date: d.date, supplierId, billNo: d.billNo ?? null, remarks: "Scan bill" }, true);
          if (!m || "error" in m) throw new Error(m && "error" in m ? String(m.error) : "Item not found");
          moveId = m.id;
        } else {
          fabricId = await createItem(tx, user, comps, d, t, l, supplierId, mrpPct);
          newFabricIds.push(fabricId);
        }
        await addPhotos(tx, fabricId, t.photos);
        await applyMeasure(tx, fabricId, t.measure);
        fabricIds.push(fabricId);
        // the short quantity sits on the line's first row
        const shortQty = shortDone.has(t.lineNo) ? 0 : round2(l.short);
        shortDone.add(t.lineNo);
        await tx.insert(S.purchaseLines).values({ purchaseId, lineNo: t.lineNo, description: l.name, qty: round2(t.qty), unit: l.unit, rate: round2(l.rate), amount: round2(t.qty * l.rate), fabricId, stockMoveId: moveId, newItem: !t.fabricId, shortQty, createdBy: user.name });
      }
      if (!d.addToPurchaseId) await setShortCredit(tx, user, purchaseId, supplierId, d);
      if (d.scanId) await tx.update(S.billScans).set({ purchaseId }).where(eq(S.billScans.id, d.scanId));
      await audit(tx, user, d.addToPurchaseId ? "update" : "create", "purchase", purchaseId, `${d.addToPurchaseId ? "stock added from scanned bill" : "scanned bill"} ${d.billNo ?? ""} · ${supplierName} ₹${d.total} · ${d.targets.length} item(s)`);
      return { purchaseId, fabricIds, newFabricIds, added: !!d.addToPurchaseId };
    })
    .catch((e: Error) => e);
  if (res instanceof Error) return fail(res.message);
  refresh();
  return ok(res);
}

/* ───── Edit a scanned bill ───── */

export type ScannedBillEdit = {
  purchaseId: number;
  files: string[];
  supplierId: number | null;
  billNo: string | null;
  date: string;
  discount: number;
  freight: number;
  gst: number;
  roundOff: number;
  total: number;
  paid: number;
  paidMode: string;
  lines: { lineNo: number; name: string; unit: "metre" | "piece"; rate: number; short: number; /** the supplier MRP its items carry (from the bill) */ mrp: number | null; parts: { fabricId: number | null; qty: number }[] }[];
};

/** A scanned purchase as the review form needs it (only purchases saved with Scan bill). */
export async function loadScannedBill(purchaseId: number): Promise<ScannedBillEdit | null> {
  await requireUser({ can: "delete" });
  const db = await getDb();
  const [p] = await db.select().from(S.purchases).where(eq(S.purchases.id, purchaseId));
  if (!p) return null;
  const rows = await db.select().from(S.purchaseLines).where(eq(S.purchaseLines.purchaseId, purchaseId)).orderBy(S.purchaseLines.lineNo, S.purchaseLines.id);
  if (!rows.length) return null;
  const [cb] = await db.select({ mode: S.cashBook.mode }).from(S.cashBook).where(sql`${S.cashBook.source} = 'purchase' and ${S.cashBook.sourceId} = ${purchaseId}`);
  // the bill's MRP is not kept on the line; its items carry it (source "supplier") — so an edit keeps it for new items
  const ids = rows.map((r) => r.fabricId).filter((x): x is number => !!x);
  const mrpOf = new Map(
    ids.length
      ? (await db.select({ id: S.fabrics.id, mrp: S.fabrics.mrp, src: S.fabrics.mrpSource }).from(S.fabrics).where(inArray(S.fabrics.id, ids))).filter((f) => f.src === "supplier" && f.mrp).map((f) => [f.id, f.mrp as number])
      : [],
  );
  const lines = new Map<number, ScannedBillEdit["lines"][number]>();
  for (const r of rows) {
    const l = lines.get(r.lineNo) ?? { lineNo: r.lineNo, name: r.description, unit: r.unit === "piece" ? ("piece" as const) : ("metre" as const), rate: r.rate, short: 0, mrp: null, parts: [] };
    l.parts.push({ fabricId: r.fabricId, qty: r.qty });
    if (l.mrp == null && r.fabricId && mrpOf.has(r.fabricId)) l.mrp = mrpOf.get(r.fabricId)!;
    l.short = round2(l.short + Number(r.shortQty ?? 0));
    lines.set(r.lineNo, l);
  }
  return {
    purchaseId,
    files: p.billFiles ?? [],
    supplierId: p.supplierId,
    billNo: p.invoiceNo,
    date: p.date,
    discount: p.discount,
    freight: p.otherCharges,
    gst: p.gstAmount,
    roundOff: p.roundOff,
    total: p.total,
    paid: p.paid,
    paidMode: cb?.mode ?? "Cash",
    lines: [...lines.values()],
  };
}

/**
 * Corrects a scanned bill: its figures, lines and where each went. Stock follows the difference per item — more → a
 * stock received entry, less → a correction (never below what is sold). Purchase, lines, stock and cash book in one
 * transaction: a failure changes nothing.
 */
export async function updateScannedBill(purchaseId: number, input: SaveScannedBill): Promise<Result<{ purchaseId: number; fabricIds: number[]; newFabricIds: number[]; added: boolean }>> {
  const user = await requireUser({ can: "delete" });
  const parsed = SaveInput.safeParse({ ...input, addToPurchaseId: null, scanId: null });
  if (!parsed.success) return fail(zodError(parsed.error));
  const d = parsed.data;
  const problem = problemOf(d);
  if (problem) return fail(problem);
  if (d.targets.some((t) => !t.fabricId && !t.newItem)) return fail("Choose an item for every line");

  const db = await getDb();
  const comps = await getSetting("compositions");
  const mrpPct = (await getSetting("shop")).mrpMarkupPct ?? 20;
  const res = await db
    .transaction(async (tx: Tx) => {
      const [p] = await tx.select().from(S.purchases).where(eq(S.purchases.id, purchaseId)).for("update");
      if (!p) throw new Error("That purchase is no longer there");
      const old = await tx.select().from(S.purchaseLines).where(eq(S.purchaseLines.purchaseId, purchaseId));
      if (!old.length) throw new Error("Only bills saved with Scan bill can be corrected here");
      const { supplierId, supplierName } = await resolveSupplier(tx, d);
      const dup = await duplicateOf(tx, { supplierId, billNo: d.billNo ?? null, date: d.date, total: d.total }, purchaseId);
      if (dup) throw new Error(`Another purchase is already this bill (${dup.reason}, ${dup.date}, ₹${dup.total})`);
      const reason = `Bill ${d.billNo ?? p.invoiceNo ?? ""} corrected`.replace("  ", " ");

      const before = new Map<number, number>();
      for (const o of old) if (o.fabricId) before.set(o.fabricId, round2((before.get(o.fabricId) ?? 0) + o.qty));
      const after = new Map<number, { qty: number; rate: number }>();
      for (const t of d.targets) {
        if (!t.fabricId) continue;
        const l = d.lines.find((x) => x.lineNo === t.lineNo)!;
        const a = after.get(t.fabricId) ?? { qty: 0, rate: l.rate };
        after.set(t.fabricId, { qty: round2(a.qty + t.qty), rate: a.rate });
      }
      // New items first (their first entry is their quantity), then the difference per existing item
      const newFabricIds: number[] = [];
      const idOf = new Map<BillTarget, number>();
      for (const t of d.targets) {
        await checkBarcode(tx, t.barcode?.trim() || null, t.fabricId);
        const l = d.lines.find((x) => x.lineNo === t.lineNo)!;
        if (t.fabricId) idOf.set(t, await existingItem(tx, t, l, before.has(t.fabricId) && before.get(t.fabricId) === after.get(t.fabricId)?.qty));
        else {
          const id = await createItem(tx, user, comps, d, t, l, supplierId, mrpPct);
          idOf.set(t, id);
          newFabricIds.push(id);
        }
      }
      const moveOf = new Map<number, number>();
      for (const fid of new Set([...before.keys(), ...after.keys()])) {
        const delta = round2((after.get(fid)?.qty ?? 0) - (before.get(fid) ?? 0));
        if (!delta) continue;
        // a piece since counted in metres: the bill's pieces must not change its metres
        const was = old.find((o: { fabricId: number | null }) => o.fabricId === fid);
        const [now] = await tx.select({ unit: S.fabrics.unit, code: S.fabrics.code }).from(S.fabrics).where(eq(S.fabrics.id, fid));
        if (was && now && now.unit !== was.unit) throw new Error(`${now.code} is now counted in ${now.unit === "piece" ? "pieces" : "metres"} — keep its quantity on this bill as it was (${before.get(fid)}). Change its stock with Adjust stock`);
        const m =
          delta > 0
            ? await receiveStock(tx, user, { fabricId: fid, metres: delta, rate: after.get(fid)!.rate, date: d.date, supplierId, billNo: d.billNo ?? null, remarks: reason }, true)
            : await correctStock(tx, user, { fabricId: fid, metres: delta, date: d.date, reason });
        if (!m || "error" in m) throw new Error(m && "error" in m ? String(m.error) : "Item not found");
        moveOf.set(fid, m.id);
      }

      await tx.update(S.purchases).set({ ...purchaseValues(d, supplierId), updatedAt: new Date() }).where(eq(S.purchases.id, purchaseId));
      await postCash(tx, { source: "purchase", sourceId: purchaseId, date: d.date, particulars: `Purchase ${d.billNo ?? ""} · ${supplierName}`.replace("  ", " "), category: "Fabric Purchase", amountOut: round2(d.paid), mode: d.paidMode });
      await tx.delete(S.purchaseLines).where(eq(S.purchaseLines.purchaseId, purchaseId));
      const wasNew = new Set(old.filter((o: { newItem: boolean }) => o.newItem).map((o: { fabricId: number | null }) => o.fabricId));
      const fabricIds: number[] = [];
      const shortDone = new Set<number>();
      for (const t of d.targets) {
        const l = d.lines.find((x) => x.lineNo === t.lineNo)!;
        const fabricId = idOf.get(t)!;
        await addPhotos(tx, fabricId, t.photos);
        await applyMeasure(tx, fabricId, t.measure);
        fabricIds.push(fabricId);
        const shortQty = shortDone.has(t.lineNo) ? 0 : round2(l.short);
        shortDone.add(t.lineNo);
        await tx.insert(S.purchaseLines).values({ purchaseId, lineNo: t.lineNo, description: l.name, qty: round2(t.qty), unit: l.unit, rate: round2(l.rate), amount: round2(t.qty * l.rate), fabricId, stockMoveId: moveOf.get(fabricId) ?? null, newItem: !t.fabricId || wasNew.has(fabricId), shortQty, createdBy: user.name });
      }
      await setShortCredit(tx, user, purchaseId, supplierId, d);
      const was = `${p.invoiceNo ?? ""} ₹${p.total} · ${old.length} line(s)`;
      await audit(tx, user, "update", "purchase", purchaseId, `scanned bill corrected — was ${was} → now ${d.billNo ?? ""} ₹${d.total} · ${d.targets.length} line(s); stock changes: ${[...moveOf.keys()].length}`);
      return { purchaseId, fabricIds, newFabricIds, added: false };
    })
    .catch((e: Error) => e);
  if (res instanceof Error) return fail(res.message);
  refresh();
  return ok(res);
}

/** Bill photos of a purchase (for the purchase list's "Bill" link). */
export async function purchaseBillFiles(ids: number[]): Promise<Result<Record<number, string[]>>> {
  await requireUser();
  if (!ids.length) return ok({});
  const db = await getDb();
  const rows = await db.select({ id: S.purchases.id, files: S.purchases.billFiles }).from(S.purchases).where(inArray(S.purchases.id, ids));
  return ok(Object.fromEntries(rows.map((r: { id: number; files: string[] }) => [r.id, r.files ?? []])));
}

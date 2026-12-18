"use server";

import { revalidatePath } from "next/cache";
import { eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { postCash } from "@/lib/cashbook";
import { getSetting } from "@/lib/settings";
import { nextNumber, pad } from "@/lib/numbering";
import { round2 } from "@/lib/utils";
import { BILL_MODEL, BillScanError, readBill, type ScannedBill } from "@/lib/bill-scan";
import { BILL_PATH_RE, billMime, readFile } from "@/lib/storage";
import { receiveStock } from "@/lib/stock-core";
import { BILL_TOLERANCE, billDifferences } from "@/lib/bill-check";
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
async function duplicateOf(db: Tx, d: { supplierId: number | null; billNo: string | null; date: string | null; total: number | null }): Promise<DuplicateBill | null> {
  if (!d.supplierId) return null;
  const rows = await db
    .select({ id: S.purchases.id, invoiceNo: S.purchases.invoiceNo, date: S.purchases.date, total: S.purchases.total, supplier: S.suppliers.name })
    .from(S.purchases)
    .leftJoin(S.suppliers, eq(S.suppliers.id, S.purchases.supplierId))
    .where(eq(S.purchases.supplierId, d.supplierId));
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
export async function findDuplicateBill(d: { supplierId: number | null; billNo: string | null; date: string | null; total: number | null }): Promise<Result<DuplicateBill | null>> {
  await requireUser({ can: "delete" });
  return ok(await duplicateOf(await getDb(), d));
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
});
const Target = z.object({
  lineNo: z.number().int().min(1),
  qty: z.coerce.number<number>().positive("Enter the quantity of every item"),
  /** existing item, or newItem */
  fabricId: optId,
  newItem: NewItem.nullable().optional(),
  barcode: optText,
});
const Line = z.object({
  lineNo: z.number().int().min(1),
  name: z.string().trim().min(1, "Every bill line needs a name"),
  qty: z.coerce.number<number>().positive("Every bill line needs a quantity"),
  unit: z.enum(["metre", "piece"]),
  rate: z.coerce.number<number>().min(0),
  amount: z.coerce.number<number>().min(0),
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
  paid: z.coerce.number<number>().min(0).default(0),
  paidMode: z.string().default("Cash"),
  /** a duplicate bill: add only its stock to this existing purchase */
  addToPurchaseId: optId,
});
export type SaveScannedBill = z.input<typeof SaveInput>;

export async function saveScannedBill(input: SaveScannedBill): Promise<Result<{ purchaseId: number; fabricIds: number[]; newFabricIds: number[]; added: boolean }>> {
  const user = await requireUser({ can: "delete" });
  const parsed = SaveInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const d = parsed.data;
  if (d.files.some((p) => !BILL_PATH_RE.test(p))) return fail("Bill photo link not recognised — add the photo again");

  // Figures must agree, or the owner confirms the difference
  const diff = billDifferences(d);
  if (!diff.ok && !d.differenceConfirmed)
    return fail(
      diff.lineErrors.length ? `Line ${diff.lineErrors.join(", ")}: qty × rate does not match the amount — fix it or confirm the difference` : `Items + GST + charges = ₹${diff.sum}, the bill says ₹${d.total} — fix it or confirm the difference`,
    );
  // Every bill line goes into stock in full (split into shades / designs)
  for (const l of d.lines) {
    const parts = d.targets.filter((t) => t.lineNo === l.lineNo);
    if (!parts.length) return fail(`Line ${l.lineNo} (${l.name}): choose the item it goes into`);
    const q = round2(parts.reduce((s, t) => s + t.qty, 0));
    if (Math.abs(q - l.qty) > 0.001) return fail(`Line ${l.lineNo} (${l.name}): the split quantities add up to ${q}, the bill says ${l.qty}`);
    if (l.unit === "piece" && (!Number.isInteger(l.qty) || parts.some((t) => !Number.isInteger(t.qty)))) return fail(`Line ${l.lineNo} (${l.name}): pieces are whole numbers`);
    if (parts.some((t) => !t.fabricId && !t.newItem)) return fail(`Line ${l.lineNo} (${l.name}): choose an existing item or fill in the new item`);
  }
  const codes = d.targets.map((t) => t.barcode?.trim().toLowerCase()).filter((x): x is string => !!x);
  if (new Set(codes).size !== codes.length) return fail("The same barcode is on two items in this bill");

  const db = await getDb();
  const comps = await getSetting("compositions");
  const res = await db
    .transaction(async (tx: Tx) => {
      // Supplier: chosen, or found by GSTIN / name, or new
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

      // Duplicate: never a second purchase; stock of the same bill never twice
      const dup = await duplicateOf(tx, { supplierId, billNo: d.billNo ?? null, date: d.date, total: d.total });
      let purchaseId: number;
      if (d.addToPurchaseId) {
        if (!dup || dup.id !== d.addToPurchaseId) {
          const [p] = await tx.select({ id: S.purchases.id }).from(S.purchases).where(eq(S.purchases.id, d.addToPurchaseId));
          if (!p) throw new Error("That purchase is no longer there");
        }
        const [{ n }] = await tx.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(S.purchaseLines).where(eq(S.purchaseLines.purchaseId, d.addToPurchaseId));
        if (n > 0) throw new Error("The stock of this bill was already added — it cannot be added twice");
        purchaseId = d.addToPurchaseId;
        // keep the purchase's figures; only attach the bill photo if it has none
        const [p] = await tx.select({ billFiles: S.purchases.billFiles }).from(S.purchases).where(eq(S.purchases.id, purchaseId));
        if (!p.billFiles?.length && d.files.length) await tx.update(S.purchases).set({ billFiles: d.files }).where(eq(S.purchases.id, purchaseId));
      } else {
        if (dup) throw Object.assign(new Error(`This bill is already in Purchases (${dup.reason}) — use “Add stock to the existing purchase”`), { duplicate: dup });
        if (d.paid > d.total) throw new Error("Paid is more than the bill total");
        const taxable = round2(d.total - d.gst);
        const [row] = await tx
          .insert(S.purchases)
          .values({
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
          })
          .returning({ id: S.purchases.id });
        purchaseId = row.id;
        await postCash(tx, {
          source: "purchase",
          sourceId: purchaseId,
          date: d.date,
          particulars: `Purchase ${d.billNo ?? ""} · ${sup?.name ?? ""}`.replace("  ", " "),
          category: "Fabric Purchase",
          amountOut: round2(d.paid),
          mode: d.paidMode,
        });
      }

      // Stock: each line, split into its shades / designs
      const fabricIds: number[] = [];
      const newFabricIds: number[] = [];
      for (const t of d.targets) {
        const l = d.lines.find((x) => x.lineNo === t.lineNo)!;
        const barcode = t.barcode?.trim() || null;
        if (barcode) {
          const [owner] = await tx.select({ id: S.fabrics.id, code: S.fabrics.code }).from(S.fabrics).where(sql`lower(${S.fabrics.barcode}) = ${barcode.toLowerCase()} or lower(${S.fabrics.code}) = ${barcode.toLowerCase()}`);
          if (owner && owner.id !== t.fabricId) throw new Error(`Barcode ${barcode} is already on ${owner.code}`);
        }
        let fabricId: number;
        let moveId: number | null = null;
        if (t.fabricId) {
          const [f] = await tx.select({ id: S.fabrics.id, unit: S.fabrics.unit, barcode: S.fabrics.barcode, code: S.fabrics.code }).from(S.fabrics).where(eq(S.fabrics.id, t.fabricId));
          if (!f) throw new Error(`Line ${t.lineNo}: that item is no longer in stock`);
          if (f.unit !== l.unit) throw new Error(`Line ${t.lineNo}: ${f.code} is counted in ${f.unit === "piece" ? "pieces" : "metres"}, the bill line in ${l.unit === "piece" ? "pieces" : "metres"}`);
          if (barcode && !f.barcode) await tx.update(S.fabrics).set({ barcode }).where(eq(S.fabrics.id, f.id));
          const m = await receiveStock(tx, user, { fabricId: f.id, metres: t.qty, rate: l.rate, date: d.date, supplierId, billNo: d.billNo ?? null, remarks: "Scan bill" }, true);
          if (!m || "error" in m) throw new Error(m && "error" in m ? String(m.error) : "Item not found");
          fabricId = f.id;
          moveId = m.id;
        } else {
          const n = t.newItem!;
          const prefix = comps.find((c) => c.name === n.composition)?.prefix ?? "OTH";
          const code = `${prefix}-${pad(await nextNumber(tx, `fabric:${prefix}`), 3)}`;
          const [f] = await tx
            .insert(S.fabrics)
            .values({ code, barcode, unit: l.unit, brand: n.brand, shade: n.shade ?? null, type: n.type ?? null, composition: n.composition, supplierId, purchaseDate: d.date, purchaseMtr: round2(t.qty), costPerMtr: round2(l.rate), saleRate: round2(n.saleRate), active: true, remarks: d.billNo ? `Bill ${d.billNo}` : null })
            .returning({ id: S.fabrics.id });
          fabricId = f.id;
          newFabricIds.push(f.id);
          await audit(tx, user, "create", "fabric", f.id, `${code} ${n.brand} (scanned bill ${d.billNo ?? ""})`);
        }
        fabricIds.push(fabricId);
        await tx.insert(S.purchaseLines).values({
          purchaseId,
          lineNo: t.lineNo,
          description: l.name,
          qty: round2(t.qty),
          unit: l.unit,
          rate: round2(l.rate),
          amount: round2(t.qty * l.rate),
          fabricId,
          stockMoveId: moveId,
          newItem: !t.fabricId,
          createdBy: user.name,
        });
      }
      if (d.scanId) await tx.update(S.billScans).set({ purchaseId }).where(eq(S.billScans.id, d.scanId));
      await audit(tx, user, d.addToPurchaseId ? "update" : "create", "purchase", purchaseId, `${d.addToPurchaseId ? "stock added from scanned bill" : "scanned bill"} ${d.billNo ?? ""} · ${sup?.name ?? ""} ₹${d.total} · ${d.targets.length} item(s)`);
      return { purchaseId, fabricIds, newFabricIds, added: !!d.addToPurchaseId };
    })
    .catch((e: Error) => e);
  if (res instanceof Error) return fail(res.message);
  revalidatePath("/purchases");
  revalidatePath("/suppliers");
  revalidatePath("/fabrics", "layout");
  revalidatePath("/");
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

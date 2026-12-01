import "server-only";
import { and, asc, desc, eq, ilike, inArray, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { getDb, schema } from "./db";
import { features } from "./db/features";
import { getSession } from "./auth";
import { can } from "./permissions";
import { RATE_KEYS, TEXT_KEYS } from "./procurement-rules";
import { mediaUrl } from "./catalogue";
import { committedMetres, coveredBy, evaluateUnits, moqText, type MoqException, type MoqLine, type MoqRule, type UnitStatus } from "./moq";

/**
 * Supplier procurement — no stock. A request is one fabric we ask a supplier for; its STAGE comes from the supplier's
 * latest answer, the customer's OK, the purchase order and receipt. "Available" is only ever what the supplier
 * confirmed on a date — it is shown with that date, never as our stock.
 */
export type Stage = "waiting" | "available" | "partial" | "not_available" | "approved" | "ordered" | "received" | "cancelled";
export const STAGES: { key: Stage; en: string; ml: string }[] = [
  { key: "waiting", en: "Waiting for supplier", ml: "സപ്ലയറുടെ മറുപടി കാത്ത്" },
  { key: "available", en: "Supplier: available", ml: "സപ്ലയറിൽ ഉണ്ട്" },
  { key: "partial", en: "Supplier: part only", ml: "കുറച്ച് മാത്രം" },
  { key: "not_available", en: "Supplier: not available", ml: "സപ്ലയറിൽ ഇല്ല" },
  { key: "approved", en: "Customer approved — order it", ml: "കസ്റ്റമർ ഓക്കെ" },
  { key: "ordered", en: "Ordered (PO placed)", ml: "ഓർഡർ ചെയ്തു" },
  { key: "received", en: "Fabric received", ml: "തുണി കിട്ടി" },
  { key: "cancelled", en: "Cancelled", ml: "റദ്ദാക്കി" },
];
export const stageLabel = (s: Stage) => STAGES.find((x) => x.key === s)!;

type StageInput = { status: string; poId: number | null; receivedAt: Date | string | null; customerApprovedAt: Date | string | null };
export function stageOf(r: StageInput): Stage {
  if (r.status === "cancelled") return "cancelled";
  if (r.receivedAt) return "received";
  if (r.poId) return "ordered";
  if ((r.status === "available" || r.status === "partial") && r.customerApprovedAt) return "approved";
  if (r.status === "available") return "available";
  if (r.status === "partial") return "partial";
  if (r.status === "not_available") return "not_available";
  return "waiting";
}
/** SQL for a stage (the list filter), the same rules as stageOf. */
function stageWhere(s: Stage): SQL {
  const t = schema.procurementRequests;
  const live = and(ne(t.status, "cancelled"), isNull(t.receivedAt), isNull(t.poId));
  switch (s) {
    case "cancelled": return eq(t.status, "cancelled");
    case "received": return and(ne(t.status, "cancelled"), isNotNull(t.receivedAt))!;
    case "ordered": return and(ne(t.status, "cancelled"), isNull(t.receivedAt), isNotNull(t.poId))!;
    case "approved": return and(live, inArray(t.status, ["available", "partial"]), isNotNull(t.customerApprovedAt))!;
    case "available": return and(live, eq(t.status, "available"), isNull(t.customerApprovedAt))!;
    case "partial": return and(live, eq(t.status, "partial"), isNull(t.customerApprovedAt))!;
    case "not_available": return and(live, eq(t.status, "not_available"))!;
    default: return and(live, eq(t.status, "pending"))!;
  }
}

/** Days since the supplier's confirmation (a confirmation goes stale: ask again before ordering). */
export const daysSince = (d: Date | string | null) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000) : null);
export const STALE_DAYS = 3;

const reqCols = () => {
  const t = schema.procurementRequests;
  return {
    id: t.id, reqNo: t.reqNo, fabricCode: t.fabricCode, fabricDesc: t.fabricDesc, supplierId: t.supplierId, supplierName: t.supplierName, catalogueVersionId: t.catalogueVersionId, brandName: t.brandName, catalogueName: t.catalogueName, quality: t.quality, metres: t.metres,
    status: t.status, availableMtr: t.availableMtr, supplierRate: t.supplierRate, moqMtr: t.moqMtr, leadDays: t.leadDays, supplierRef: t.supplierRef,
    confirmedAt: t.confirmedAt, confirmedVia: t.confirmedVia, sellingRate: t.sellingRate, customerApprovedAt: t.customerApprovedAt, customerApprovedBy: t.customerApprovedBy,
    customerApprovalNote: t.customerApprovalNote, poId: t.poId, receivedAt: t.receivedAt, cancelledReason: t.cancelledReason, note: t.note, createdBy: t.createdBy,
    createdAt: t.createdAt, catalogueItemId: t.catalogueItemId, orderId: t.orderId, webOrderId: t.webOrderId, customerId: t.customerId,
    approvedMetres: t.approvedMetres, approvedRate: t.approvedRate, approvalVersion: t.approvalVersion, supplyFlag: t.supplyFlag, supplyFlagMtr: t.supplyFlagMtr, supplyFlagNote: t.supplyFlagNote, supplyFlagAt: t.supplyFlagAt, rowVersion: t.rowVersion, cancelledBy: t.cancelledBy,
    bulkOrderId: t.bulkOrderId, groupKind: t.groupKind, groupKey: t.groupKey, bulkNo: schema.bulkOrders.orderNo, institution: schema.bulkOrders.institution,
    customerName: schema.customers.name, orderNo: schema.orders.orderNo, poNo: schema.procurementPos.poNo, expectedDate: schema.procurementPos.expectedDate,
  };
};
/** Does the signed-in user hold the "prices" permission (owner / partner)? Without it NO supplier rate, selling rate, amount or total is read into a page, a prop or an API response. */
export async function mayPrice() {
  const u = await getSession();
  return !!u && can(u.role, "prices");
}
/** Remove the rate fields AND the free-text fields (notes, reasons, evidence) from a row for users without "prices" (the keys are deleted, not blanked: they are not in the payload at all). */
function strip<T extends object>(row: T, prices: boolean): T {
  if (prices) return row;
  const o = { ...row } as Record<string, unknown>;
  for (const k of RATE_KEYS) delete o[k];
  for (const k of TEXT_KEYS) delete o[k];
  return o as T;
}
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);
type Raw = { createdAt: Date | string; confirmedAt: Date | string | null; customerApprovedAt: Date | string | null; receivedAt: Date | string | null };
const tidy = <T extends Raw & StageInput>(r: T) => ({ ...r, createdAt: iso(r.createdAt)!, confirmedAt: iso(r.confirmedAt), customerApprovedAt: iso(r.customerApprovedAt), receivedAt: iso(r.receivedAt), stage: stageOf(r), confirmedDays: daysSince(r.confirmedAt) });

async function selectRequests(where: SQL | undefined, limit = 300) {
  const db = await getDb();
  const t = schema.procurementRequests;
  const rows = await db
    .select(reqCols())
    .from(t)
    .leftJoin(schema.customers, eq(schema.customers.id, t.customerId))
    .leftJoin(schema.orders, eq(schema.orders.id, t.orderId))
    .leftJoin(schema.bulkOrders, eq(schema.bulkOrders.id, t.bulkOrderId))
    .leftJoin(schema.procurementPos, eq(schema.procurementPos.id, t.poId))
    .where(where)
    .orderBy(desc(t.id))
    .limit(limit);
  const prices = await mayPrice();
  return rows.map((r) => strip(tidy(r), prices));
}
export type RequestRow = Awaited<ReturnType<typeof selectRequests>>[number];

/** The list page: one stage (or all open), searched by code / supplier / customer / PR no. */
export async function requestList(f: { stage?: string; q?: string; supplierId?: number; flag?: string }) {
  const t = schema.procurementRequests;
  const w: SQL[] = [];
  const st = STAGES.find((s) => s.key === f.stage)?.key;
  if (st) w.push(stageWhere(st));
  else if (f.stage !== "all") w.push(and(ne(t.status, "cancelled"), isNull(t.receivedAt))!);
  if (f.flag) w.push(isNotNull(t.supplyFlag));
  if (f.supplierId) w.push(eq(t.supplierId, f.supplierId));
  if (f.q?.trim()) {
    const q = `%${f.q.trim()}%`;
    w.push(or(ilike(t.fabricCode, q), ilike(t.supplierName, q), ilike(t.brandName, q), ilike(t.catalogueName, q), ilike(t.quality, q), ilike(t.reqNo, q), ilike(schema.customers.name, q), ilike(schema.orders.orderNo, q))!);
  }
  return selectRequests(w.length ? and(...w) : undefined);
}

export async function flaggedCount() {
  const db = await getDb();
  const [r] = await db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(schema.procurementRequests).where(isNotNull(schema.procurementRequests.supplyFlag));
  return r?.n ?? 0;
}

export async function stageCounts() {
  const db = await getDb();
  const t = schema.procurementRequests;
  const rows = await db.select({ status: t.status, poId: t.poId, receivedAt: t.receivedAt, customerApprovedAt: t.customerApprovedAt }).from(t);
  const c: Record<string, number> = {};
  for (const r of rows) c[stageOf(r)] = (c[stageOf(r)] ?? 0) + 1;
  return c;
}

/** One request with its answers, its purchase order, what it is for, and earlier purchases of the same code. */
export async function requestFull(id: number) {
  const [r] = await selectRequests(eq(schema.procurementRequests.id, id), 1);
  if (!r) return null;
  const db = await getDb();
  const [responses, item, history, webOrder] = await Promise.all([
    db.select().from(schema.procurementResponses).where(eq(schema.procurementResponses.requestId, id)).orderBy(desc(schema.procurementResponses.id)),
    r.catalogueItemId
      ? db
          .select({ recordId: schema.catalogueItems.recordId, thumbKey: schema.catalogueItems.thumbKey, imageKey: schema.catalogueItems.imageKey, pageKey: schema.catalogueItems.pageKey, collection: schema.catalogueItems.collectionName, identifierType: schema.catalogueItems.identifierType, reviewStatus: schema.catalogueItems.reviewStatus, sourcePdf: schema.catalogueVersions.sourcePdf, page: schema.catalogueItems.sourcePage })
          .from(schema.catalogueItems)
          .innerJoin(schema.catalogueVersions, eq(schema.catalogueVersions.id, schema.catalogueItems.versionId))
          .where(eq(schema.catalogueItems.id, r.catalogueItemId))
      : Promise.resolve([]),
    purchaseHistory({ code: r.fabricCode, supplierId: r.supplierId, catalogueVersionId: r.catalogueVersionId, brandName: r.brandName, catalogueName: r.catalogueName, quality: r.quality, sameIdentity: true, excludePo: r.poId }),
    r.webOrderId ? db.select({ id: schema.webOrders.id, name: schema.webOrders.name }).from(schema.webOrders).where(eq(schema.webOrders.id, r.webOrderId)) : Promise.resolve([]),
  ]);
  const it = item[0];
  const prices = await mayPrice();
  const approvals = await db.select().from(schema.procurementApprovals).where(eq(schema.procurementApprovals.requestId, id)).orderBy(desc(schema.procurementApprovals.id));
  return {
    ...r,
    responses: responses.map((x) => strip({ ...x, createdAt: iso(x.createdAt)! }, prices)),
    approvals: approvals.map((x) => strip({ ...x, at: iso(x.at)! }, prices)),
    swatch: it ? { ...it, thumb: mediaUrl(it.thumbKey), image: mediaUrl(it.imageKey), pageImage: mediaUrl(it.pageKey) } : null,
    history,
    webOrder: webOrder[0] ?? null,
  };
}
export type RequestFull = NonNullable<Awaited<ReturnType<typeof requestFull>>>;

/**
 * Purchase history: PO lines, newest first — by supplier (ID), by fabric code, or all. With sameIdentity the lines are only
 * those of the SAME fabric: same supplier, catalogue, quality and code (the same code under another quality is another fabric).
 */
export async function purchaseHistory(f: { code?: string; supplierId?: number | null; supplier?: string; quality?: string | null; sameIdentity?: boolean; catalogueVersionId?: number | null; brandName?: string | null; catalogueName?: string | null; excludePo?: number | null; limit?: number }) {
  const db = await getDb();
  const l = schema.procurementPoLines;
  const p = schema.procurementPos;
  const w: SQL[] = [];
  if (f.code) w.push(eq(l.fabricCode, f.code));
  if (f.supplierId) w.push(eq(p.supplierId, f.supplierId));
  else if (f.sameIdentity && f.supplierId == null) w.push(isNull(p.supplierId));
  if (f.supplier && !f.sameIdentity) w.push(ilike(p.supplierName, `%${f.supplier}%`));
  if (f.quality) w.push(eq(l.quality, f.quality));
  if (f.sameIdentity) {
    w.push(f.catalogueVersionId ? eq(l.catalogueVersionId, f.catalogueVersionId) : isNull(l.catalogueVersionId));
    w.push(f.brandName ? eq(l.brandName, f.brandName) : isNull(l.brandName));
    w.push(f.catalogueName ? eq(l.catalogueName, f.catalogueName) : isNull(l.catalogueName));
    w.push(f.quality ? eq(l.quality, f.quality) : isNull(l.quality));
  }
  if (f.excludePo) w.push(ne(p.id, f.excludePo));
  const rows = await db
    .select({ poId: p.id, poNo: p.poNo, supplierId: p.supplierId, supplierName: p.supplierName, status: p.status, orderDate: p.orderDate, expectedDate: p.expectedDate, receivedDate: p.receivedDate, fabricCode: l.fabricCode, brandName: l.brandName, catalogueName: l.catalogueName, quality: l.quality, description: l.description, metres: l.metres, rate: l.rate, amount: l.amount, requestId: l.requestId })
    .from(l)
    .innerJoin(p, eq(p.id, l.poId))
    .where(w.length ? and(...w) : undefined)
    .orderBy(desc(p.id), asc(l.id))
    .limit(f.limit ?? 200);
  const prices = await mayPrice();
  return rows.map((r) => strip(r, prices));
}

/** Purchase orders (newest first) with their line count. */
export async function poList(f: { supplier?: string; supplierId?: number; status?: string }) {
  const db = await getDb();
  const p = schema.procurementPos;
  const w: SQL[] = [];
  if (f.supplierId) w.push(eq(p.supplierId, f.supplierId));
  else if (f.supplier) w.push(ilike(p.supplierName, `%${f.supplier}%`));
  if (f.status) w.push(eq(p.status, f.status));
  return db
    .select({ id: p.id, poNo: p.poNo, supplierId: p.supplierId, supplierName: p.supplierName, status: p.status, orderDate: p.orderDate, expectedDate: p.expectedDate, receivedDate: p.receivedDate, total: p.total, lines: sql<number>`(select count(*) from procurement_po_lines l where l.po_id = ${p.id})`.mapWith(Number) })
    .from(p)
    .where(w.length ? and(...w) : undefined)
    .orderBy(desc(p.id))
    .limit(300)
    .then(async (rows) => { const prices = await mayPrice(); return rows.map((r) => strip(r, prices)); });
}

export async function poFull(id: number) {
  const db = await getDb();
  const [po] = await db.select().from(schema.procurementPos).where(eq(schema.procurementPos.id, id));
  if (!po) return null;
  const lines = await db
    .select({ id: schema.procurementPoLines.id, fabricCode: schema.procurementPoLines.fabricCode, brandName: schema.procurementPoLines.brandName, catalogueName: schema.procurementPoLines.catalogueName, quality: schema.procurementPoLines.quality, description: schema.procurementPoLines.description, metres: schema.procurementPoLines.metres, rate: schema.procurementPoLines.rate, amount: schema.procurementPoLines.amount, receivedMetres: schema.procurementPoLines.receivedMetres, requestId: schema.procurementPoLines.requestId, reqNo: schema.procurementRequests.reqNo, orderId: schema.procurementRequests.orderId, orderNo: schema.orders.orderNo, customerName: schema.customers.name })
    .from(schema.procurementPoLines)
    .leftJoin(schema.procurementRequests, eq(schema.procurementRequests.id, schema.procurementPoLines.requestId))
    .leftJoin(schema.orders, eq(schema.orders.id, schema.procurementRequests.orderId))
    .leftJoin(schema.customers, eq(schema.customers.id, schema.procurementRequests.customerId))
    .where(eq(schema.procurementPoLines.poId, id))
    .orderBy(asc(schema.procurementPoLines.id));
  const prices = await mayPrice();
  const [receipts, changes] = await Promise.all([
    db.select().from(schema.procurementReceipts).where(eq(schema.procurementReceipts.poId, id)).orderBy(asc(schema.procurementReceipts.id)),
    db.select({ c: schema.procurementPoLineChanges, fabricCode: schema.procurementPoLines.fabricCode }).from(schema.procurementPoLineChanges).innerJoin(schema.procurementPoLines, eq(schema.procurementPoLines.id, schema.procurementPoLineChanges.poLineId)).where(eq(schema.procurementPoLines.poId, id)).orderBy(asc(schema.procurementPoLineChanges.id)),
  ]);
  const flags = await db.select({ id: schema.procurementRequests.id, reqNo: schema.procurementRequests.reqNo, fabricCode: schema.procurementRequests.fabricCode, flag: schema.procurementRequests.supplyFlag, mtr: schema.procurementRequests.supplyFlagMtr, detail: schema.procurementRequests.supplyFlagNote }).from(schema.procurementRequests).where(and(eq(schema.procurementRequests.poId, id), isNotNull(schema.procurementRequests.supplyFlag)));
  return strip({ ...po, createdAt: iso(po.createdAt)!, updatedAt: iso(po.updatedAt)!, lines: lines.map((l) => strip(l, prices)), receipts: receipts.map((x) => strip({ ...x, recordedAt: iso(x.recordedAt)! }, prices)), changes: changes.map((x) => strip({ ...x.c, fabricCode: x.fabricCode, at: iso(x.c.at)! }, prices)), flags }, prices);
}

/** Requests for one stitching order / website order (the panels on those pages). Empty before migration 0039. */
export async function requestsFor(where: { orderId?: number; webOrderId?: number; bulkOrderId?: number }) {
  if (!(await features()).procurement) return null;
  const t = schema.procurementRequests;
  return selectRequests(where.bulkOrderId ? eq(t.bulkOrderId, where.bulkOrderId) : where.orderId ? eq(t.orderId, where.orderId) : eq(t.webOrderId, where.webOrderId!), 50);
}

/** Supplier-wise catalogue: each supplier PDF with its swatch counts and the linked supplier. */
export async function supplierCatalogues() {
  const db = await getDb();
  const v = schema.catalogueVersions;
  const t = schema.catalogueItems;
  return db
    .select({ id: v.id, supplierName: v.supplierName, supplierId: v.supplierId, brandName: v.brandName, catalogueName: v.catalogueName, assignment: v.supplierAssignment, basis: v.supplierBasis, linkedName: schema.suppliers.name, sourcePdf: v.sourcePdf, label: v.versionLabel, n: sql<number>`count(${t.id})`.mapWith(Number), confirmed: sql<number>`count(${t.id}) filter (where ${t.identifierType} = 'confirmed_fabric_code')`.mapWith(Number) })
    .from(v)
    .leftJoin(t, eq(t.versionId, v.id))
    .leftJoin(schema.suppliers, eq(schema.suppliers.id, v.supplierId))
    .groupBy(v.id, schema.suppliers.name)
    .orderBy(asc(v.supplierName), asc(v.sourcePdf));
}


/* ───────────── order groups and MOQ ───────────── */

/** "St. Mary's School — BO-0012" · "SO-1055 · Rahul" · "Website order #9" · "No order (stands alone)". */
export function groupLabel(r: { groupKind: string; bulkNo?: string | null; institution?: string | null; orderNo?: string | null; customerName?: string | null; webOrderId?: number | null }) {
  if (r.groupKind === "bulk") return `${r.institution ?? "School"} — ${r.bulkNo ?? "Bulk order"}`;
  if (r.groupKind === "order") return `${r.orderNo ?? "Order"}${r.customerName ? ` · ${r.customerName}` : ""}`;
  if (r.groupKind === "web") return `Website order #${r.webOrderId ?? ""}`;
  return "No order (stands alone)";
}

export const asRule = (r: typeof schema.moqRules.$inferSelect): MoqRule => ({ id: r.id, supplierId: r.supplierId, scope: r.scope as MoqRule["scope"], brandName: r.brandName, catalogueVersionId: r.catalogueVersionId, quality: r.quality, fabricCode: r.fabricCode, basis: r.basis as MoqRule["basis"], minMetres: r.minMetres, noMoq: r.noMoqRequired, active: r.active });
export async function activeMoqRules(): Promise<MoqRule[]> {
  const db = await getDb();
  return (await db.select().from(schema.moqRules).where(eq(schema.moqRules.active, true))).map(asRule);
}
export const asLine = (r: { id: number | null; supplierId: number | null; groupKey: string | null; groupKind: string; catalogueVersionId: number | null; brandName: string | null; catalogueName: string | null; quality: string | null; fabricCode: string; metres: number }, onPo = false): MoqLine => ({ requestId: r.id, supplierId: r.supplierId, groupKey: r.groupKey, groupKind: r.groupKind, catalogueVersionId: r.catalogueVersionId, brandName: r.brandName, catalogueName: r.catalogueName, quality: r.quality, code: r.fabricCode, metres: r.metres, onPo });

type Dbx = Pick<Awaited<ReturnType<typeof getDb>>, "select" | "update">;

/**
 * The COMMITTED lines of one order group × supplier: what counts towards MOQ (see committedMetres) — everything already on a live purchase order
 * (at its PO quantity) plus every other request that is supplier-confirmed AND customer-approved (at the lower of the two quantities).
 * `override` replaces a request's committed metres (e.g. a PO about to be placed, or 0 for a cancellation). Zero-metre lines are kept so the unit still exists.
 */
export async function committedLines(db: Dbx, groupKey: string, supplierId: number, override?: Map<number, number>): Promise<MoqLine[]> {
  const t = schema.procurementRequests;
  const rows = await db
    .select({ r: t, poLine: schema.procurementPoLines.metres })
    .from(t)
    .leftJoin(schema.procurementPoLines, and(eq(schema.procurementPoLines.requestId, t.id), eq(schema.procurementPoLines.poId, t.poId)))
    .where(and(eq(t.groupKey, groupKey), eq(t.supplierId, supplierId)));
  return rows.map(({ r, poLine }) => {
    const m = override?.has(r.id) ? override.get(r.id)! : committedMetres({ cancelled: r.status === "cancelled", status: r.status, customerApproved: r.customerApprovedAt != null, metres: r.metres, approvedMetres: r.approvedMetres, availableMtr: r.availableMtr, poLineMetres: r.poId != null ? poLine : null });
    return asLine({ ...r, metres: m }, r.poId != null);
  });
}

/** The MOQ position of one request: its unit's TOTAL committed quantity (all POs and all approved requests of the same group + supplier), and the unit it falls in. */
export async function requestMoq(r: { id: number; supplierId: number | null; groupKey: string | null; groupKind: string; catalogueVersionId: number | null; brandName: string | null; catalogueName: string | null; quality: string | null; fabricCode: string; metres: number }) {
  const db = await getDb();
  const rules = await activeMoqRules();
  const lines = r.groupKey && r.supplierId != null ? await committedLines(db, r.groupKey, r.supplierId) : [asLine(r)];
  const units = evaluateUnits(rules, lines);
  const unit: UnitStatus | undefined = units.find((u) => u.requestIds.includes(r.id)) ?? units[0];
  return { unit: unit ?? null, groupRequests: lines.length, counted: lines.find((l) => l.requestId === r.id)?.metres ?? 0 };
}

export async function moqRuleList() {
  const db = await getDb();
  const m = schema.moqRules;
  const prices = await mayPrice();
  const rows = await db
    .select({ id: m.id, supplierId: m.supplierId, supplierName: schema.suppliers.name, scope: m.scope, brandName: m.brandName, catalogueVersionId: m.catalogueVersionId, catalogueName: schema.catalogueVersions.catalogueName, catalogueBrand: schema.catalogueVersions.brandName, quality: m.quality, fabricCode: m.fabricCode, basis: m.basis, minMetres: m.minMetres, noMoqRequired: m.noMoqRequired, noMoqConfirmedBy: m.noMoqConfirmedBy, noMoqConfirmedVia: m.noMoqConfirmedVia, noMoqConfirmedOn: m.noMoqConfirmedOn, noMoqEvidence: m.noMoqEvidence, note: m.note, active: m.active, updatedBy: m.updatedBy, updatedAt: m.updatedAt })
    .from(m)
    .innerJoin(schema.suppliers, eq(schema.suppliers.id, m.supplierId))
    .leftJoin(schema.catalogueVersions, eq(schema.catalogueVersions.id, m.catalogueVersionId))
    .orderBy(asc(schema.suppliers.name), desc(m.active), asc(m.scope), asc(m.id));
  return rows.map((r) => strip(r, prices));
}

export async function exceptionsForRequest(groupKey: string | null, supplierId: number | null) {
  if (!groupKey || supplierId == null) return [];
  const db = await getDb();
  const e = schema.moqExceptions;
  const prices = await mayPrice();
  return (await db.select().from(e).where(and(eq(e.groupKey, groupKey), eq(e.supplierId, supplierId))).orderBy(desc(e.id))).map((x) => strip(x, prices));
}


/** For the "Order together" lots: the MOQ position of each school Bulk Order × supplier lot (all of its committed quantity, not just what is ticked). Keyed `supplierId|groupKey`. */
export async function lotMoqStatus(rows: { supplierId: number | null; groupKey: string | null; school: boolean }[]): Promise<Record<string, { blocked: boolean; lines: string[] }>> {
  const db = await getDb();
  const rules = await activeMoqRules();
  const out: Record<string, { blocked: boolean; lines: string[] }> = {};
  for (const r of rows) {
    const key = `${r.supplierId ?? "none"}|${r.groupKey}`;
    if (!r.school || r.supplierId == null || !r.groupKey || out[key]) continue;
    const units = evaluateUnits(rules, await committedLines(db, r.groupKey, r.supplierId));
    const live = units.filter((u) => u.metres > 0);
    out[key] = { blocked: live.some((u) => u.status === "short" || u.status === "not_set"), lines: live.map((u) => `${u.label}: ${moqText(u)}`) };
  }
  return out;
}


/**
 * Re-derive the supply flags of one order group × supplier after ANY change (a supplier answer, an approval, a cancellation, a PO amendment …).
 * A request on a PLACED purchase order is flagged
 *   - shortfall_on_po : the supplier's latest confirmed availability is below what was ordered
 *   - moq_at_risk     : a purchase order exists and the group's committed total has fallen below its MOQ (not covered by an approved exception)
 * and every other request is unflagged. Always consistent with the data — never set by hand.
 */
const groupKind = (k: string | null) => (k ?? "").split(":")[0];
export async function refreshSupplyFlags(db: Dbx, groupKey: string | null, supplierId: number | null): Promise<void> {
  if (!groupKey || supplierId == null) return;
  const t = schema.procurementRequests;
  const rows = await db
    .select({ r: t, poLine: schema.procurementPoLines.metres, poStatus: schema.procurementPos.status })
    .from(t)
    .leftJoin(schema.procurementPoLines, and(eq(schema.procurementPoLines.requestId, t.id), eq(schema.procurementPoLines.poId, t.poId)))
    .leftJoin(schema.procurementPos, eq(schema.procurementPos.id, t.poId))
    .where(and(eq(t.groupKey, groupKey), eq(t.supplierId, supplierId)));
  const rules = await activeMoqRules();
  const exceptions = (await db.select().from(schema.moqExceptions).where(and(eq(schema.moqExceptions.groupKey, groupKey), eq(schema.moqExceptions.supplierId, supplierId)))) as MoqException[];
  const units = evaluateUnits(rules, await committedLines(db, groupKey, supplierId));
  for (const { r, poLine, poStatus } of rows) {
    let flag: string | null = null, mtr: number | null = null, note: string | null = null;
    const live = r.status !== "cancelled" && r.poId != null && poLine != null && poStatus === "placed" && !r.receivedAt;
    if (live) {
      const avail = r.status === "available" || r.status === "partial" ? (r.availableMtr ?? Infinity) : 0;
      if (avail < poLine!) {
        flag = "shortfall_on_po"; mtr = Math.round((poLine! - avail) * 100) / 100;
        note = `The supplier now confirms ${avail === 0 ? "none" : `only ${avail} m`}; ${poLine} m are on the purchase order.`;
      } else {
        const u = units.find((x) => x.requestIds.includes(r.id));
        if (u && u.status === "short" && u.hasPo && !coveredBy(u, exceptions)) {
          flag = "moq_at_risk"; mtr = u.shortBy; note = `${u.label}: ${u.metres} m committed of the ${u.moq} m MOQ — ${u.shortBy} m short while a purchase order exists.`;
        }
        else if (u && u.status === "not_set" && u.hasPo && groupKind(r.groupKey) === "bulk") {
          // the MOQ rule was deleted / changed after the order was placed: the group is "MOQ Not Set" again — the owner must record the supplier's MOQ (or "no MOQ required") before the order can be closed
          flag = "moq_at_risk"; mtr = null; note = `${u.label}: MOQ Not Set (the rule was removed after the order was placed) — the owner records the supplier's MOQ, or that the supplier confirmed no MOQ.`;
        }
      }
    }
    const same = (r.supplyFlag ?? null) === flag && (r.supplyFlagMtr == null ? null : Number(r.supplyFlagMtr)) === mtr && (r.supplyFlagNote ?? null) === note;
    if (!same) await db.update(t).set({ supplyFlag: flag, supplyFlagMtr: mtr, supplyFlagNote: note, supplyFlagAt: flag ? new Date() : null }).where(eq(t.id, r.id));
  }
}

"use server";

import { revalidatePath } from "next/cache";
import { and, asc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { can } from "@/lib/permissions";
import { features } from "@/lib/db/features";
import { nextNumber, pad } from "@/lib/numbering";
import { mediaUrl } from "@/lib/catalogue";
import { identityFromCatalogue, poSupplierProblem } from "@/lib/procurement-rules";
import { NO_SUPPLIER } from "@/lib/supplier-map";
import { round2, today } from "@/lib/utils";
import { fail, ok, type Result } from "./util";

/*
 * Supplier procurement. Rules:
 *  - anyone signed in may ask a supplier (create a request) and write down the supplier's answer (available / part /
 *    not available, metres, lead time) — but supplier and selling RATES, the customer's OK and purchase orders are for
 *    the owner and partners (Perm "prices");
 *  - a purchase order needs the supplier's confirmation AND the customer's OK on the price;
 *  - nothing here adds to or takes from the shop's fabric stock.
 */
const ready = async () => (await features()).procurement;
const refresh = (id?: number) => {
  revalidatePath("/procurement");
  if (id) revalidatePath(`/procurement/${id}`);
};
const num = z.coerce.number<number>().finite();

/** Catalogue search for a new request: by code / collection, optionally one supplier PDF. Internal — any review state. */
export async function searchCatalogue(q: string, versionId?: number | null) {
  await requireUser();
  if (!(await features()).catalogue || q.trim().length < 1) return [];
  const db = await getDb();
  const t = schema.catalogueItems;
  const v = schema.catalogueVersions;
  const like = `%${q.trim()}%`;
  const rows = await db
    .select({ id: t.id, recordId: t.recordId, code: t.printedIdentifier, type: t.identifierType, collection: t.collectionName, page: t.sourcePage, thumbKey: t.thumbKey, versionId: v.id, brandName: v.brandName, catalogueName: v.catalogueName, assignment: v.supplierAssignment, supplierId: v.supplierId, supplierMasterName: schema.suppliers.name, sourcePdf: v.sourcePdf, label: v.versionLabel })
    .from(t)
    .innerJoin(v, eq(v.id, t.versionId))
    .leftJoin(schema.suppliers, eq(schema.suppliers.id, v.supplierId))
    .where(and(or(ilike(t.printedIdentifier, like), ilike(t.collectionName, like)), versionId ? eq(t.versionId, versionId) : undefined, sql`${t.identifierType} <> 'unlabelled'`))
    .orderBy(sql`case when ${t.printedIdentifier} ilike ${q.trim()} then 0 else 1 end`, asc(t.printedIdentifier))
    .limit(30);
  return rows.map((r) => ({ ...r, thumb: mediaUrl(r.thumbKey) }));
}
export type CatalogueHit = Awaited<ReturnType<typeof searchCatalogue>>[number];

const NewRequest = z.object({
  /** a catalogue swatch: supplier, brand, catalogue, quality and code are then taken from the catalogue on the server */
  catalogueItemId: z.number().int().positive().nullable().optional(),
  /** typed by hand (not in a catalogue): the supplier must be one of the Suppliers — never free text */
  supplierId: z.number().int().positive().nullable().optional(),
  fabricCode: z.string().trim().max(60).optional(),
  fabricDesc: z.string().trim().max(200).optional(),
  brandName: z.string().trim().max(80).optional(),
  catalogueName: z.string().trim().max(120).optional(),
  quality: z.string().trim().max(120).optional(),
  metres: num.positive("Metres needed"),
  orderId: z.number().int().positive().nullable().optional(),
  webOrderId: z.number().int().positive().nullable().optional(),
  customerId: z.number().int().positive().nullable().optional(),
  note: z.string().trim().max(400).optional(),
});

/** Ask a supplier for a fabric (status: waiting for the supplier's answer). Supplier identity is decided here, from IDs. */
export async function createRequest(input: z.input<typeof NewRequest>): Promise<Result<{ id: number; reqNo: string }>> {
  const user = await requireUser();
  if (!(await ready())) return fail("Update the database first (migration 0040)");
  const p = NewRequest.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the form");
  const d = p.data;
  const db = await getDb();
  // 1. the fabric's identity — from the catalogue when chosen there, otherwise from the form (supplier from the master list)
  let id: { supplierId: number | null; catalogueVersionId: number | null; brandName: string | null; catalogueName: string | null; quality: string | null; code: string };
  if (d.catalogueItemId) {
    const [row] = await db
      .select({ code: schema.catalogueItems.printedIdentifier, collection: schema.catalogueItems.collectionName, versionId: schema.catalogueVersions.id, supplierId: schema.catalogueVersions.supplierId, brandName: schema.catalogueVersions.brandName, catalogueName: schema.catalogueVersions.catalogueName, assignment: schema.catalogueVersions.supplierAssignment, sourcePdf: schema.catalogueVersions.sourcePdf })
      .from(schema.catalogueItems)
      .innerJoin(schema.catalogueVersions, eq(schema.catalogueVersions.id, schema.catalogueItems.versionId))
      .where(eq(schema.catalogueItems.id, d.catalogueItemId));
    if (!row) return fail("That catalogue swatch was not found");
    id = identityFromCatalogue({ versionId: row.versionId, supplierId: row.supplierId, brandName: row.brandName, catalogueName: row.catalogueName, supplierAssignment: row.assignment, sourcePdf: row.sourcePdf }, { printedIdentifier: row.code, collectionName: row.collection });
    if (!id.code) return fail("This swatch has no code — ask the supplier which fabric it is and type it by hand");
  } else {
    if (!d.fabricCode) return fail("Fabric code");
    if (!d.supplierId) return fail("Choose the supplier from the list");
    id = { supplierId: d.supplierId, catalogueVersionId: null, brandName: d.brandName || null, catalogueName: d.catalogueName || null, quality: d.quality || null, code: d.fabricCode };
  }
  // 2. the supplier: an ID that exists in Suppliers (its name is only for display)
  let supplierName = NO_SUPPLIER;
  if (id.supplierId != null) {
    const sup = await db.select({ name: schema.suppliers.name }).from(schema.suppliers).where(eq(schema.suppliers.id, id.supplierId));
    if (!sup[0]) return fail("That supplier is not in the Suppliers list");
    supplierName = sup[0].name;
  }
  // the customer follows the order it is for
  let customerId = d.customerId ?? null;
  if (d.orderId) customerId = (await db.select({ c: schema.orders.customerId }).from(schema.orders).where(eq(schema.orders.id, d.orderId)))[0]?.c ?? customerId;
  else if (d.webOrderId) customerId = (await db.select({ c: schema.webOrders.customerId }).from(schema.webOrders).where(eq(schema.webOrders.id, d.webOrderId)))[0]?.c ?? customerId;
  const row = await db.transaction(async (tx) => {
    const reqNo = `PR-${pad(await nextNumber(tx, "PR"))}`;
    const [r] = await tx
      .insert(schema.procurementRequests)
      .values({ reqNo, catalogueItemId: d.catalogueItemId ?? null, fabricCode: id.code, fabricDesc: d.fabricDesc || null, supplierId: id.supplierId, supplierName, catalogueVersionId: id.catalogueVersionId, brandName: id.brandName, catalogueName: id.catalogueName, quality: id.quality, metres: d.metres, orderId: d.orderId ?? null, webOrderId: d.webOrderId ?? null, customerId, note: d.note || null, createdBy: user.name })
      .returning({ id: schema.procurementRequests.id, reqNo: schema.procurementRequests.reqNo });
    await audit(tx, user, "create", "procurement", r.id, `${reqNo} ${[id.brandName, id.catalogueName, id.quality].filter(Boolean).join(" / ")} ${id.code} ${d.metres} m from ${supplierName}${id.supplierId == null ? " (supplier not assigned)" : ""}`);
    return r;
  });
  refresh();
  if (d.orderId) revalidatePath(`/orders/${d.orderId}`);
  return ok(row);
}

/** A request with no supplier (an unassigned catalogue such as Accord, or one made before the supplier master): give it a supplier from the list. Owner / partner. */
export async function assignRequestSupplier(input: { id: number; supplierId: number }): Promise<Result<null>> {
  const user = await requireUser();
  if (!can(user.role, "prices")) return fail("Only the owner or a partner can assign a supplier");
  if (!(await ready())) return fail("Update the database first (migration 0040)");
  const db = await getDb();
  const t = schema.procurementRequests;
  const [r] = await db.select().from(t).where(eq(t.id, input.id));
  if (!r) return fail("Request not found");
  if (r.poId || r.status === "cancelled") return fail("This request is already ordered or cancelled");
  if (r.supplierId != null) return fail("This request already has a supplier");
  const [sup] = await db.select({ name: schema.suppliers.name }).from(schema.suppliers).where(eq(schema.suppliers.id, input.supplierId));
  if (!sup) return fail("That supplier is not in the Suppliers list");
  await db.update(t).set({ supplierId: input.supplierId, supplierName: sup.name, updatedAt: new Date() }).where(eq(t.id, r.id));
  await audit(db, user, "update", "procurement", r.id, `${r.reqNo} supplier assigned: ${sup.name} (id ${input.supplierId})`);
  refresh(r.id);
  return ok(null);
}

const Answer = z.object({
  id: z.number().int().positive(),
  status: z.enum(["pending", "available", "partial", "not_available"]),
  availableMtr: num.nonnegative().nullable().optional(),
  supplierRate: num.nonnegative().nullable().optional(),
  moqMtr: num.nonnegative().nullable().optional(),
  leadDays: z.coerce.number<number>().int().min(0).max(365).nullable().optional(),
  supplierRef: z.string().trim().max(80).optional(),
  via: z.string().trim().max(40).optional(),
  note: z.string().trim().max(400).optional(),
});

/** Write down the supplier's answer (kept in the history; the request shows the latest). */
export async function recordSupplierAnswer(input: z.input<typeof Answer>): Promise<Result<null>> {
  const user = await requireUser();
  if (!(await ready())) return fail("Update the database first (migration 0040)");
  const p = Answer.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the answer");
  const d = p.data;
  const rates = can(user.role, "prices");
  if (d.supplierRate != null && !rates) return fail("Only the owner or a partner can enter the supplier's rate");
  const db = await getDb();
  const t = schema.procurementRequests;
  const [r] = await db.select().from(t).where(eq(t.id, d.id));
  if (!r) return fail("Request not found");
  if (r.status === "cancelled" || r.poId) return fail("This request is already ordered or cancelled");
  if (d.status === "available" || d.status === "partial") {
    if (d.availableMtr == null || d.availableMtr <= 0) return fail("How many metres did the supplier confirm?");
    if (d.status === "partial" && d.availableMtr >= r.metres) return fail(`Part only means less than the ${r.metres} m needed — choose Available`);
  }
  const confirmed = d.status !== "pending";
  // a new answer about availability or price means the customer's OK must be given again
  const priceChanged = d.supplierRate != null && r.supplierRate != null && d.supplierRate !== r.supplierRate;
  const resetApproval = !!r.customerApprovedAt && (d.status === "not_available" || d.status === "pending" || priceChanged);
  await db.transaction(async (tx) => {
    await tx.insert(schema.procurementResponses).values({ requestId: d.id, status: d.status, availableMtr: d.availableMtr ?? null, supplierRate: rates ? (d.supplierRate ?? null) : null, moqMtr: d.moqMtr ?? null, leadDays: d.leadDays ?? null, supplierRef: d.supplierRef || null, via: d.via || null, note: d.note || null, recordedBy: user.name });
    await tx
      .update(t)
      .set({
        status: d.status,
        availableMtr: d.status === "available" || d.status === "partial" ? (d.availableMtr ?? null) : null,
        ...(rates ? { supplierRate: d.supplierRate ?? r.supplierRate } : {}),
        moqMtr: d.moqMtr ?? null,
        leadDays: d.leadDays ?? null,
        supplierRef: d.supplierRef || r.supplierRef,
        confirmedAt: confirmed ? new Date() : null,
        confirmedVia: confirmed ? d.via || null : null,
        ...(resetApproval ? { customerApprovedAt: null, customerApprovedBy: null, customerApprovalNote: "Supplier answer changed — ask the customer again" } : {}),
        updatedAt: new Date(),
      })
      .where(eq(t.id, d.id));
    await audit(tx, user, "update", "procurement", d.id, `${r.reqNo} supplier: ${d.status}${d.availableMtr != null ? ` ${d.availableMtr} m` : ""}`);
  });
  refresh(d.id);
  return ok(null);
}

const Approval = z.object({ id: z.number().int().positive(), sellingRate: num.positive("Selling rate per metre"), supplierRate: num.nonnegative().nullable().optional(), approved: z.boolean(), note: z.string().trim().max(300).optional() });

/** Our price to the customer, and the customer's OK (or taking it back). Owner / partner. */
export async function setCustomerApproval(input: z.input<typeof Approval>): Promise<Result<null>> {
  const user = await requireUser();
  if (!can(user.role, "prices")) return fail("Only the owner or a partner can set the price and the customer's OK");
  if (!(await ready())) return fail("Update the database first (migration 0040)");
  const p = Approval.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the price");
  const d = p.data;
  const db = await getDb();
  const t = schema.procurementRequests;
  const [r] = await db.select().from(t).where(eq(t.id, d.id));
  if (!r) return fail("Request not found");
  if (r.poId || r.status === "cancelled") return fail("This request is already ordered or cancelled");
  if (d.approved && r.status !== "available" && r.status !== "partial") return fail("The supplier has not confirmed this fabric yet");
  const supplierRate = d.supplierRate ?? r.supplierRate;
  if (d.approved && supplierRate == null) return fail("Enter the supplier's rate first");
  await db
    .update(t)
    .set({ sellingRate: d.sellingRate, supplierRate, customerApprovedAt: d.approved ? new Date() : null, customerApprovedBy: d.approved ? user.name : null, customerApprovalNote: d.note || null, updatedAt: new Date() })
    .where(eq(t.id, d.id));
  await audit(db, user, "update", "procurement", d.id, `${r.reqNo} customer ${d.approved ? "approved" : "not approved"} at ₹${d.sellingRate}/m`);
  refresh(d.id);
  return ok(null);
}

const NewPo = z.object({
  requestIds: z.array(z.number().int().positive()).min(1).max(30),
  expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected delivery date"),
  note: z.string().trim().max(400).optional(),
  metres: z.record(z.string(), num.positive()).optional(),
});

/** Purchase order for confirmed, customer-approved requests of ONE supplier. Owner / partner. */
export async function createPo(input: z.input<typeof NewPo>): Promise<Result<{ id: number; poNo: string }>> {
  const user = await requireUser();
  if (!can(user.role, "prices")) return fail("Only the owner or a partner can place a purchase order");
  if (!(await ready())) return fail("Update the database first (migration 0040)");
  const p = NewPo.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the order");
  const d = p.data;
  if (d.expectedDate < today()) return fail("Expected delivery cannot be in the past");
  const db = await getDb();
  const t = schema.procurementRequests;
  const rows = await db.select().from(t).where(inArray(t.id, d.requestIds));
  if (rows.length !== d.requestIds.length) return fail("A request was not found");
  for (const r of rows) {
    if (r.status === "cancelled") return fail(`${r.reqNo} is cancelled`);
    if (r.poId) return fail(`${r.reqNo} is already on a purchase order`);
    if (r.status !== "available" && r.status !== "partial") return fail(`${r.reqNo}: the supplier has not confirmed it`);
    if (!r.customerApprovedAt) return fail(`${r.reqNo}: the customer has not approved the price yet`);
    if (r.supplierRate == null) return fail(`${r.reqNo}: no supplier rate`);
  }
  // suppliers are compared by ID only (never by name)
  const sp = poSupplierProblem(rows.map((r) => ({ reqNo: r.reqNo, supplierId: r.supplierId })));
  if (sp) return fail(sp);
  const [supplier] = await db.select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers).where(eq(schema.suppliers.id, rows[0].supplierId!));
  if (!supplier) return fail("The supplier is not in the Suppliers list any more");
  try {
    const res = await db.transaction(async (tx) => {
      const poNo = `PO-${pad(await nextNumber(tx, "PO"))}`;
      const lines = rows.map((r) => {
        const metres = d.metres?.[String(r.id)] ?? Math.min(r.metres, r.availableMtr ?? r.metres);
        if (r.availableMtr != null && metres > r.availableMtr) throw new Error(`${r.reqNo}: the supplier confirmed only ${r.availableMtr} m`);
        return { requestId: r.id, fabricCode: r.fabricCode, description: r.fabricDesc, catalogueVersionId: r.catalogueVersionId, brandName: r.brandName, catalogueName: r.catalogueName, quality: r.quality, metres, rate: r.supplierRate!, amount: round2(metres * r.supplierRate!) };
      });
      const [po] = await tx
        .insert(schema.procurementPos)
        .values({ poNo, supplierId: supplier.id, supplierName: supplier.name, orderDate: today(), expectedDate: d.expectedDate, total: round2(lines.reduce((a, l) => a + l.amount, 0)), note: d.note || null, createdBy: user.name })
        .returning({ id: schema.procurementPos.id, poNo: schema.procurementPos.poNo });
      await tx.insert(schema.procurementPoLines).values(lines.map((l) => ({ ...l, poId: po.id })));
      // linked only if still free (two people ordering at once: the second finds them taken)
      const taken = await tx.update(t).set({ poId: po.id, updatedAt: new Date() }).where(and(inArray(t.id, d.requestIds), isNull(t.poId))).returning({ id: t.id });
      if (taken.length !== d.requestIds.length) throw new Error("A request was ordered by someone else just now — refresh");
      await audit(tx, user, "create", "purchase-order", po.id, `${poNo} ${supplier.name} (id ${supplier.id}): ${lines.map((l) => `${[l.brandName, l.catalogueName, l.quality].filter(Boolean).join(" / ")} ${l.fabricCode} ${l.metres} m`).join(", ")}`);
      return po;
    });
    refresh();
    revalidatePath("/procurement/pos");
    return ok(res);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not place the order");
  }
}

/** The fabric came from the supplier (for the customer's order — NOT added to shop stock). */
export async function receivePo(input: { id: number; date?: string }): Promise<Result<null>> {
  const user = await requireUser();
  if (!(await ready())) return fail("Update the database first (migration 0040)");
  const db = await getDb();
  const [po] = await db.select().from(schema.procurementPos).where(eq(schema.procurementPos.id, input.id));
  if (!po) return fail("Purchase order not found");
  if (po.status !== "placed") return fail(`This purchase order is ${po.status}`);
  const date = input.date && /^\d{4}-\d{2}-\d{2}$/.test(input.date) ? input.date : today();
  await db.transaction(async (tx) => {
    await tx.update(schema.procurementPos).set({ status: "received", receivedDate: date, updatedAt: new Date() }).where(eq(schema.procurementPos.id, po.id));
    await tx.update(schema.procurementRequests).set({ receivedAt: new Date(`${date}T12:00:00+05:30`), updatedAt: new Date() }).where(eq(schema.procurementRequests.poId, po.id));
    await audit(tx, user, "update", "purchase-order", po.id, `${po.poNo} received ${date}`);
  });
  refresh();
  revalidatePath(`/procurement/pos/${po.id}`);
  return ok(null);
}

/** Cancel a purchase order (its requests go back to "customer approved"). Owner / partner. */
export async function cancelPo(input: { id: number; reason: string }): Promise<Result<null>> {
  const user = await requireUser();
  if (!can(user.role, "prices")) return fail("Only the owner or a partner can cancel a purchase order");
  const reason = input.reason?.trim();
  if (!reason) return fail("Write why it is cancelled");
  const db = await getDb();
  const [po] = await db.select().from(schema.procurementPos).where(eq(schema.procurementPos.id, input.id));
  if (!po) return fail("Purchase order not found");
  if (po.status !== "placed") return fail(`This purchase order is ${po.status}`);
  await db.transaction(async (tx) => {
    await tx.update(schema.procurementPos).set({ status: "cancelled", cancelledReason: reason, updatedAt: new Date() }).where(eq(schema.procurementPos.id, po.id));
    await tx.update(schema.procurementRequests).set({ poId: null, updatedAt: new Date() }).where(eq(schema.procurementRequests.poId, po.id));
    await audit(tx, user, "update", "purchase-order", po.id, `${po.poNo} cancelled — ${reason}`);
  });
  refresh();
  revalidatePath(`/procurement/pos/${po.id}`);
  return ok(null);
}

/** Cancel a request that is not on a purchase order (customer changed mind, chose another fabric …). */
export async function cancelRequest(input: { id: number; reason: string }): Promise<Result<null>> {
  const user = await requireUser();
  const reason = input.reason?.trim();
  if (!reason) return fail("Write why it is cancelled");
  const db = await getDb();
  const t = schema.procurementRequests;
  const [r] = await db.select().from(t).where(eq(t.id, input.id));
  if (!r) return fail("Request not found");
  if (r.poId) return fail("It is on a purchase order — cancel the purchase order first");
  await db.update(t).set({ status: "cancelled", cancelledReason: reason, updatedAt: new Date() }).where(eq(t.id, r.id));
  await audit(db, user, "update", "procurement", r.id, `${r.reqNo} cancelled — ${reason}`);
  refresh(r.id);
  return ok(null);
}

/** Set the supplier of a catalogue (PDF) — from the Suppliers list, with an audit row (old → new). New requests from it carry that supplier; requests already made keep theirs. Owner / partner. */
export async function linkCatalogueSupplier(input: { versionId: number; supplierId: number | null }): Promise<Result<null>> {
  const user = await requireUser();
  if (!can(user.role, "prices")) return fail("Only the owner or a partner can link suppliers");
  const db = await getDb();
  const v = schema.catalogueVersions;
  const [cur] = await db.select({ supplierId: v.supplierId, name: v.sourcePdf, assignment: v.supplierAssignment }).from(v).where(eq(v.id, input.versionId));
  if (!cur) return fail("Catalogue not found");
  if (input.supplierId != null) {
    const [sup] = await db.select({ id: schema.suppliers.id }).from(schema.suppliers).where(eq(schema.suppliers.id, input.supplierId));
    if (!sup) return fail("That supplier is not in the Suppliers list");
  }
  await db.update(v).set({ supplierId: input.supplierId, supplierAssignment: input.supplierId == null ? (cur.assignment === "pending_identification" ? "pending_identification" : "unassigned") : "assigned", supplierBasis: `linked by ${user.name}` }).where(eq(v.id, input.versionId));
  await audit(db, user, "update", "catalogue-version", input.versionId, `${cur.name}: supplier ${cur.supplierId ?? "none"} → ${input.supplierId ?? "none"}`);
  revalidatePath("/procurement/catalogue");
  return ok(null);
}

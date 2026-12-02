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
import { round2, today } from "@/lib/utils";
import { PHONE_HELP, toIntlPhone } from "@/lib/phone";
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
    .select({ id: t.id, recordId: t.recordId, code: t.printedIdentifier, type: t.identifierType, collection: t.collectionName, page: t.sourcePage, thumbKey: t.thumbKey, supplierName: v.supplierName, supplierId: v.supplierId, sourcePdf: v.sourcePdf, label: v.versionLabel })
    .from(t)
    .innerJoin(v, eq(v.id, t.versionId))
    .where(and(or(ilike(t.printedIdentifier, like), ilike(t.collectionName, like)), versionId ? eq(t.versionId, versionId) : undefined, sql`${t.identifierType} <> 'unlabelled'`))
    .orderBy(sql`case when ${t.printedIdentifier} ilike ${q.trim()} then 0 else 1 end`, asc(t.printedIdentifier))
    .limit(30);
  return rows.map((r) => ({ ...r, thumb: mediaUrl(r.thumbKey) }));
}
export type CatalogueHit = Awaited<ReturnType<typeof searchCatalogue>>[number];

const NewRequest = z.object({
  catalogueItemId: z.number().int().positive().nullable().optional(),
  fabricCode: z.string().trim().min(1, "Fabric code").max(60),
  fabricDesc: z.string().trim().max(200).optional(),
  supplierId: z.number().int().positive().nullable().optional(),
  supplierName: z.string().trim().min(1, "Supplier").max(80),
  metres: num.positive("Metres needed"),
  orderId: z.number().int().positive().nullable().optional(),
  webOrderId: z.number().int().positive().nullable().optional(),
  customerId: z.number().int().positive().nullable().optional(),
  note: z.string().trim().max(400).optional(),
});

/** Ask a supplier for a fabric (status: waiting for the supplier's answer). */
export async function createRequest(input: z.input<typeof NewRequest>): Promise<Result<{ id: number; reqNo: string }>> {
  const user = await requireUser();
  if (!(await ready())) return fail("Update the database first (migration 0039)");
  const p = NewRequest.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the form");
  const d = p.data;
  const db = await getDb();
  // the customer follows the order it is for
  let customerId = d.customerId ?? null;
  if (d.orderId) customerId = (await db.select({ c: schema.orders.customerId }).from(schema.orders).where(eq(schema.orders.id, d.orderId)))[0]?.c ?? customerId;
  else if (d.webOrderId) customerId = (await db.select({ c: schema.webOrders.customerId }).from(schema.webOrders).where(eq(schema.webOrders.id, d.webOrderId)))[0]?.c ?? customerId;
  const row = await db.transaction(async (tx) => {
    const reqNo = `PR-${pad(await nextNumber(tx, "PR"))}`;
    const [r] = await tx
      .insert(schema.procurementRequests)
      .values({ reqNo, catalogueItemId: d.catalogueItemId ?? null, fabricCode: d.fabricCode, fabricDesc: d.fabricDesc || null, supplierId: d.supplierId ?? null, supplierName: d.supplierName, metres: d.metres, orderId: d.orderId ?? null, webOrderId: d.webOrderId ?? null, customerId, note: d.note || null, createdBy: user.name })
      .returning({ id: schema.procurementRequests.id, reqNo: schema.procurementRequests.reqNo });
    await audit(tx, user, "create", "procurement", r.id, `${reqNo} ${d.fabricCode} ${d.metres} m from ${d.supplierName}`);
    return r;
  });
  refresh();
  if (d.orderId) revalidatePath(`/orders/${d.orderId}`);
  return ok(row);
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
  if (!(await ready())) return fail("Update the database first (migration 0039)");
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
  if (!(await ready())) return fail("Update the database first (migration 0039)");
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
  if (!(await ready())) return fail("Update the database first (migration 0039)");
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
  const suppliers = new Set(rows.map((r) => r.supplierName.trim().toLowerCase()));
  if (suppliers.size > 1) return fail("One purchase order is for one supplier — these requests are for different suppliers");
  try {
    const res = await db.transaction(async (tx) => {
      const poNo = `PO-${pad(await nextNumber(tx, "PO"))}`;
      const lines = rows.map((r) => {
        const metres = d.metres?.[String(r.id)] ?? Math.min(r.metres, r.availableMtr ?? r.metres);
        if (r.availableMtr != null && metres > r.availableMtr) throw new Error(`${r.reqNo}: the supplier confirmed only ${r.availableMtr} m`);
        return { requestId: r.id, fabricCode: r.fabricCode, description: r.fabricDesc, metres, rate: r.supplierRate!, amount: round2(metres * r.supplierRate!) };
      });
      const [po] = await tx
        .insert(schema.procurementPos)
        .values({ poNo, supplierId: rows[0].supplierId, supplierName: rows[0].supplierName, orderDate: today(), expectedDate: d.expectedDate, total: round2(lines.reduce((a, l) => a + l.amount, 0)), note: d.note || null, createdBy: user.name })
        .returning({ id: schema.procurementPos.id, poNo: schema.procurementPos.poNo });
      await tx.insert(schema.procurementPoLines).values(lines.map((l) => ({ ...l, poId: po.id })));
      // linked only if still free (two people ordering at once: the second finds them taken)
      const taken = await tx.update(t).set({ poId: po.id, updatedAt: new Date() }).where(and(inArray(t.id, d.requestIds), isNull(t.poId))).returning({ id: t.id });
      if (taken.length !== d.requestIds.length) throw new Error("A request was ordered by someone else just now — refresh");
      await audit(tx, user, "create", "purchase-order", po.id, `${poNo} ${rows[0].supplierName}: ${lines.map((l) => `${l.fabricCode} ${l.metres} m`).join(", ")}`);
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
  if (!(await ready())) return fail("Update the database first (migration 0039)");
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

/** Link a supplier catalogue (PDF) to a supplier in Suppliers — new requests from it then carry that supplier. */
export async function linkCatalogueSupplier(input: { versionId: number; supplierId: number | null }): Promise<Result<null>> {
  const user = await requireUser();
  if (!can(user.role, "prices")) return fail("Only the owner or a partner can link suppliers");
  const db = await getDb();
  await db.update(schema.catalogueVersions).set({ supplierId: input.supplierId }).where(eq(schema.catalogueVersions.id, input.versionId));
  await audit(db, user, "update", "catalogue-version", input.versionId, `supplier → ${input.supplierId ?? "none"}`);
  revalidatePath("/procurement/catalogue");
  return ok(null);
}

/** Save a supplier's WhatsApp number from the request / purchase order page (anyone signed in, like Suppliers). */
export async function setSupplierPhone(input: { supplierId: number; phone: string }): Promise<Result<{ phone: string }>> {
  const user = await requireUser();
  const phone = toIntlPhone(input.phone);
  if (!phone) return fail(`Phone number not readable — ${PHONE_HELP}`);
  const db = await getDb();
  const [s] = await db.update(schema.suppliers).set({ phone }).where(eq(schema.suppliers.id, input.supplierId)).returning({ id: schema.suppliers.id, name: schema.suppliers.name });
  if (!s) return fail("Supplier not found");
  await audit(db, user, "update", "supplier", s.id, `WhatsApp number ${phone} (from procurement)`);
  revalidatePath("/suppliers");
  revalidatePath(`/suppliers/${s.id}`);
  revalidatePath("/procurement", "layout");
  return ok({ phone });
}

/** Note in the request's history that the supplier was asked on WhatsApp (the status stays as it is). */
export async function noteAskedOnWhatsApp(id: number): Promise<Result<null>> {
  const user = await requireUser();
  if (!(await ready())) return fail("Update the database first (migration 0039)");
  const db = await getDb();
  const t = schema.procurementRequests;
  const [r] = await db.select({ id: t.id, status: t.status, poId: t.poId }).from(t).where(eq(t.id, id));
  if (!r || r.status === "cancelled" || r.poId) return ok(null);
  await db.insert(schema.procurementResponses).values({ requestId: id, status: "asked", via: "WhatsApp", note: "Message opened in WhatsApp", recordedBy: user.name });
  refresh(id);
  return ok(null);
}

/** Note on the purchase order that it was sent to the supplier on WhatsApp (audit log). */
export async function notePoSent(id: number): Promise<Result<null>> {
  const user = await requireUser({ can: "prices" });
  const db = await getDb();
  const [po] = await db.select({ id: schema.procurementPos.id, poNo: schema.procurementPos.poNo }).from(schema.procurementPos).where(eq(schema.procurementPos.id, id));
  if (po) await audit(db, user, "update", "procurement_po", po.id, `${po.poNo} sent to the supplier on WhatsApp`);
  return ok(null);
}

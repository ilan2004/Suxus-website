"use server";

import { revalidatePath } from "next/cache";
import { and, asc, eq, ilike, inArray, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { can } from "@/lib/permissions";
import { features } from "@/lib/db/features";
import { nextNumber, pad } from "@/lib/numbering";
import { mediaUrl } from "@/lib/catalogue";
import { PO_INSTRUCTION_CODES, identityFromCatalogue, poSupplierProblem, reasonProblem } from "@/lib/procurement-rules";
import { cancelGuard, groupLinkProblem, groupOf, poGroupProblem, poMoqCheck, moqText, evaluateUnits, resolveRule, SCOPES, type MoqException } from "@/lib/moq";
import { activeMoqRules, committedLines, refreshSupplyFlags } from "@/lib/procurement";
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
/** Serialise everything that changes the committed total of one order group × supplier (PO placement, cancellation, approval taken back): the rows are locked until the transaction ends. */
async function lockUnitGroup(tx: { execute: (q: ReturnType<typeof sql>) => Promise<unknown> }, groupKey: string | null, supplierId: number | null) {
  if (!groupKey || supplierId == null) return;
  await tx.execute(sql`select id from procurement_requests where group_key = ${groupKey} and supplier_id = ${supplierId} order by id for update`);
}

/** Would taking this request out of the committed total (cancel / approval withdrawn) break the MOQ of a unit that already has a purchase order? Bulk groups only. */
async function cancelGuardProblem(tx: Parameters<typeof committedLines>[0], r: { id: number; groupKind: string; groupKey: string | null; supplierId: number | null }, newCommitted = 0): Promise<string | null> {
  if (r.groupKind !== "bulk" || !r.groupKey || r.supplierId == null) return null;
  const rules = await activeMoqRules();
  const exRows = (await tx.select().from(schema.moqExceptions).where(and(eq(schema.moqExceptions.groupKey, r.groupKey), eq(schema.moqExceptions.supplierId, r.supplierId)))) as MoqException[];
  const before = await committedLines(tx, r.groupKey, r.supplierId);
  const after = await committedLines(tx, r.groupKey, r.supplierId, new Map([[r.id, newCommitted]]));
  const g = cancelGuard(rules, before, after, exRows);
  if (g.ok) return null;
  return `Blocked — this would take ${g.blocked.map((u) => `${u.label} to ${u.metres} m, below its MOQ of ${u.moq} m`).join("; ")} while a purchase order already exists. To go ahead, the supplier's agreement must be recorded and the owner must approve (below-MOQ exception).`;
}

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
  /** a school's Bulk Order — its own procurement group (MOQ is counted inside it only) */
  bulkOrderId: z.number().int().positive().nullable().optional(),
  customerId: z.number().int().positive().nullable().optional(),
  note: z.string().trim().max(400).optional(),
});

/** Ask a supplier for a fabric (status: waiting for the supplier's answer). Supplier identity is decided here, from IDs. */
export async function createRequest(input: z.input<typeof NewRequest>): Promise<Result<{ id: number; reqNo: string }>> {
  const user = await requireUser();
  if (!(await ready())) return fail("Update the database first (migration 0041)");
  const p = NewRequest.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the form");
  const d = p.data;
  const lp = groupLinkProblem(d);
  if (lp) return fail(lp);
  const db = await getDb();
  if (d.bulkOrderId) {
    const [bo] = await db.select({ id: schema.bulkOrders.id }).from(schema.bulkOrders).where(eq(schema.bulkOrders.id, d.bulkOrderId));
    if (!bo) return fail("That Bulk Order was not found");
  }
  const grp = groupOf(d);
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
      .values({ reqNo, catalogueItemId: d.catalogueItemId ?? null, fabricCode: id.code, fabricDesc: d.fabricDesc || null, supplierId: id.supplierId, supplierName, catalogueVersionId: id.catalogueVersionId, brandName: id.brandName, catalogueName: id.catalogueName, quality: id.quality, metres: d.metres, orderId: d.orderId ?? null, webOrderId: d.webOrderId ?? null, bulkOrderId: d.bulkOrderId ?? null, groupKind: grp.kind, groupKey: grp.key, customerId, note: d.note || null, createdBy: user.name })
      .returning({ id: schema.procurementRequests.id, reqNo: schema.procurementRequests.reqNo });
    // a request linked to no order stands alone: its group is itself (set once — the database never lets it change)
    if (!grp.key) await tx.update(schema.procurementRequests).set({ groupKey: `solo:${r.id}` }).where(eq(schema.procurementRequests.id, r.id));
    await audit(tx, user, "create", "procurement", r.id, `${reqNo} ${[id.brandName, id.catalogueName, id.quality].filter(Boolean).join(" / ")} ${id.code} ${d.metres} m from ${supplierName}${id.supplierId == null ? " (supplier not assigned)" : ""} [${grp.key ?? `solo:${r.id}`}]`);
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
  if (!(await ready())) return fail("Update the database first (migration 0041)");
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

const STALE = "This record was changed by someone else while you had it open — refresh the page and check it again";
const staleVersion = (seen: number | null | undefined, now: number) => seen != null && seen !== now;
const lockRequest = (tx: { execute: (q: ReturnType<typeof sql>) => Promise<unknown> }, id: number) => tx.execute(sql`select id from procurement_requests where id = ${id} for update`);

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
  /** the row_version the screen showed — a newer state is not overwritten */
  version: z.number().int().nonnegative().nullable().optional(),
});

/**
 * Write down the supplier's answer (every answer is kept in the history; the request shows the latest).
 * An answer that REDUCES what the supplier confirms is assessed against what already depends on it:
 *   - a customer approval for more than the supplier now confirms is withdrawn automatically (the customer must be asked again);
 *   - a request on a placed purchase order is flagged (shortfall) — the PO is NOT silently changed: amend the line (supplier re-confirmed + customer re-approved) or cancel the PO;
 *   - the group's MOQ position is re-checked and the affected orders flagged.
 * Nothing can be ordered above the latest confirmed availability (checked again at order time, and by a database trigger).
 */
export async function recordSupplierAnswer(input: z.input<typeof Answer>): Promise<Result<null>> {
  const user = await requireUser();
  if (!(await ready())) return fail("Update the database first (migration 0043)");
  const p = Answer.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the answer");
  const d = p.data;
  const rates = can(user.role, "prices");
  if (d.supplierRate != null && !rates) return fail("Only the owner or a partner can enter the supplier's rate");
  const db = await getDb();
  const t = schema.procurementRequests;
  try {
    await db.transaction(async (tx) => {
      const [r0] = await tx.select().from(t).where(eq(t.id, d.id));
      if (!r0) throw new Error("Request not found");
      await lockUnitGroup(tx, r0.groupKey, r0.supplierId);
      await lockRequest(tx, d.id);
      const [r] = await tx.select().from(t).where(eq(t.id, d.id));
      if (staleVersion(d.version, r.rowVersion)) throw new Error(STALE);
      if (r.status === "cancelled") throw new Error("This request is cancelled");
      if (r.receivedAt) throw new Error("The fabric of this request has already been received");
      const onPo = r.poId != null;
      if (d.status === "available" || d.status === "partial") {
        if (d.availableMtr == null || d.availableMtr <= 0) throw new Error("How many metres did the supplier confirm?");
        if (d.status === "partial" && d.availableMtr >= r.metres) throw new Error(`Part only means less than the ${r.metres} m needed — choose Available`);
      }
      if (onPo && d.supplierRate != null && r.supplierRate != null && d.supplierRate !== r.supplierRate) throw new Error("The supplier's rate cannot change after a purchase order is placed — cancel the purchase order first");
      const [poLine] = onPo ? await tx.select({ metres: schema.procurementPoLines.metres }).from(schema.procurementPoLines).where(and(eq(schema.procurementPoLines.requestId, r.id), eq(schema.procurementPoLines.poId, r.poId!))) : [];
      const confirmed = d.status !== "pending";
      const newEff = d.status === "available" || d.status === "partial" ? d.availableMtr! : 0;
      const priceChanged = !onPo && d.supplierRate != null && r.supplierRate != null && d.supplierRate !== r.supplierRate;
      const approved = !!r.customerApprovedAt && !onPo;
      const tooLittle = approved && r.approvedMetres != null && newEff < r.approvedMetres;
      const invalidate = approved && (tooLittle || priceChanged);
      const impact: string[] = [];
      if (invalidate) {
        const why = tooLittle ? `the supplier now confirms ${newEff === 0 ? "none" : `only ${newEff} m`} but the customer had approved ${r.approvedMetres} m` : "the supplier's rate changed";
        impact.push(`Customer approval withdrawn automatically — ${why}. The customer must be asked again.`);
        await tx.insert(schema.procurementApprovals).values({ requestId: r.id, version: r.approvalVersion, event: "invalidated", metres: r.approvedMetres, sellingRate: r.approvedRate, supplierRate: r.supplierRate, reason: `automatic: ${why}`, by: user.name });
      }
      if (onPo && poLine && newEff < poLine.metres) impact.push(`Shortfall on the purchase order: ${poLine.metres} m ordered, the supplier now confirms ${newEff === 0 ? "none" : `only ${newEff} m`} (${Math.round((poLine.metres - newEff) * 100) / 100} m short). The PO is unchanged until it is amended (supplier re-confirms + customer re-approves) or cancelled.`);
      const [resp] = await tx.insert(schema.procurementResponses).values({ requestId: d.id, status: d.status, availableMtr: d.availableMtr ?? null, supplierRate: rates ? (d.supplierRate ?? null) : null, moqMtr: d.moqMtr ?? null, leadDays: d.leadDays ?? null, supplierRef: d.supplierRef || null, via: d.via || null, note: d.note || null, impactNote: impact.join(" ") || null, recordedBy: user.name }).returning({ id: schema.procurementResponses.id });
      await tx
        .update(t)
        .set({
          status: d.status,
          availableMtr: d.status === "available" || d.status === "partial" ? (d.availableMtr ?? null) : null,
          ...(rates && !onPo ? { supplierRate: d.supplierRate ?? r.supplierRate } : {}),
          moqMtr: d.moqMtr ?? null,
          leadDays: d.leadDays ?? null,
          supplierRef: d.supplierRef || r.supplierRef,
          confirmedAt: confirmed ? new Date() : null,
          confirmedVia: confirmed ? d.via || null : null,
          ...(invalidate ? { customerApprovedAt: null, customerApprovedBy: null, approvedMetres: null, approvedRate: null, customerApprovalNote: "Supplier answer changed — ask the customer again" } : {}),
          updatedAt: new Date(),
        })
        .where(eq(t.id, d.id));
      await refreshSupplyFlags(tx, r.groupKey, r.supplierId);
      // MOQ consequences for OTHER requests of the group (flagged by the refresh)
      if (r.groupKey && r.supplierId != null) {
        const risk = await tx.select({ reqNo: t.reqNo }).from(t).where(and(eq(t.groupKey, r.groupKey), eq(t.supplierId, r.supplierId), eq(t.supplyFlag, "moq_at_risk")));
        if (risk.length) { impact.push(`MOQ at risk: a purchase order exists and the group's committed total is now below its MOQ (${risk.map((x) => x.reqNo).join(", ")}).`); }
      }
      if (impact.length) await tx.update(schema.procurementResponses).set({ impactNote: impact.join(" ") }).where(eq(schema.procurementResponses.id, resp.id));
      await audit(tx, user, "update", "procurement", d.id, `${r.reqNo} supplier: ${d.status}${d.availableMtr != null ? ` ${d.availableMtr} m` : ""}${impact.length ? ` — IMPACT: ${impact.join(" ")}` : ""}`);
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not save the answer");
  }
  refresh(d.id);
  revalidatePath("/procurement/pos");
  return ok(null);
}

const Approval = z.object({
  id: z.number().int().positive(),
  sellingRate: num.positive("Selling rate per metre"),
  /** the metres the customer approved (default: the lower of the metres asked and the supplier confirmed) */
  metres: num.positive("Approved metres").nullable().optional(),
  supplierRate: num.nonnegative().nullable().optional(),
  approved: z.boolean(),
  note: z.string().trim().max(300).optional(),
  version: z.number().int().nonnegative().nullable().optional(),
});

/**
 * Our price to the customer, and the customer's OK (or taking it back). Owner / partner.
 * The approval is a SNAPSHOT: the exact metres and selling rate the customer agreed to. Approving again with a different quantity or rate is a NEW
 * approval version (the old one is kept in procurement_approvals, marked invalidated); an approval is never silently reused.
 */
export async function setCustomerApproval(input: z.input<typeof Approval>): Promise<Result<null>> {
  const user = await requireUser();
  if (!can(user.role, "prices")) return fail("Only the owner or a partner can set the price and the customer's OK");
  if (!(await ready())) return fail("Update the database first (migration 0043)");
  const p = Approval.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the price");
  const d = p.data;
  const db = await getDb();
  const t = schema.procurementRequests;
  try {
    await db.transaction(async (tx) => {
      const [r0] = await tx.select().from(t).where(eq(t.id, d.id));
      if (!r0) throw new Error("Request not found");
      await lockUnitGroup(tx, r0.groupKey, r0.supplierId);
      await lockRequest(tx, d.id);
      const [r] = await tx.select().from(t).where(eq(t.id, d.id));
      if (staleVersion(d.version, r.rowVersion)) throw new Error(STALE);
      if (r.poId || r.status === "cancelled") throw new Error("This request is already ordered or cancelled");
      const supplierRate = d.supplierRate ?? r.supplierRate;
      if (d.approved) {
        if (r.status !== "available" && r.status !== "partial") throw new Error("The supplier has not confirmed this fabric yet");
        if (supplierRate == null) throw new Error("Enter the supplier's rate first");
        const maxM = Math.min(r.metres, r.availableMtr ?? r.metres);
        const m = round2(d.metres ?? maxM);
        if (m <= 0 || m > maxM) throw new Error(`The customer can approve at most ${maxM} m (the lower of the metres asked and what the supplier confirmed)`);
        const same = r.customerApprovedAt && r.approvedMetres === m && r.approvedRate === d.sellingRate;
        if (same) return;
        if (r.customerApprovedAt) {
          // a change of metres or rate = the old approval is invalidated, a new one is given. A smaller approved quantity may break an MOQ that already has a purchase order.
          if (m < (r.approvedMetres ?? m)) { const bad = await cancelGuardProblem(tx, r, m); if (bad) throw new Error(bad); }
          await tx.insert(schema.procurementApprovals).values({ requestId: r.id, version: r.approvalVersion, event: "invalidated", metres: r.approvedMetres, sellingRate: r.approvedRate, supplierRate: r.supplierRate, reason: `changed: ${r.approvedMetres} m → ${m} m${r.approvedRate !== d.sellingRate ? ", selling rate changed" : ""}`, by: user.name });
        }
        const version = r.approvalVersion + 1;
        await tx.update(t).set({ sellingRate: d.sellingRate, supplierRate, customerApprovedAt: new Date(), customerApprovedBy: user.name, customerApprovalNote: d.note || null, approvedMetres: m, approvedRate: d.sellingRate, approvalVersion: version, updatedAt: new Date() }).where(eq(t.id, d.id));
        await tx.insert(schema.procurementApprovals).values({ requestId: r.id, version, event: "approved", metres: m, sellingRate: d.sellingRate, supplierRate, reason: d.note || null, by: user.name });
        await audit(tx, user, "update", "procurement", d.id, `${r.reqNo} customer approved v${version}: ${m} m at ₹${d.sellingRate}/m`);
      } else {
        if (r.customerApprovedAt) {
          const bad = await cancelGuardProblem(tx, r);
          if (bad) throw new Error(bad);
          await tx.insert(schema.procurementApprovals).values({ requestId: r.id, version: r.approvalVersion, event: "withdrawn", metres: r.approvedMetres, sellingRate: r.approvedRate, supplierRate: r.supplierRate, reason: d.note || "the customer did not approve / took the approval back", by: user.name });
        }
        await tx.update(t).set({ sellingRate: d.sellingRate, supplierRate, customerApprovedAt: null, customerApprovedBy: null, approvedMetres: null, approvedRate: null, customerApprovalNote: d.note || null, updatedAt: new Date() }).where(eq(t.id, d.id));
        await audit(tx, user, "update", "procurement", d.id, `${r.reqNo} customer not approved (quoted ₹${d.sellingRate}/m)${r.customerApprovedAt ? " — earlier approval withdrawn" : ""}`);
      }
      await refreshSupplyFlags(tx, r.groupKey, r.supplierId);
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not save");
  }
  refresh(d.id);
  return ok(null);
}

const NewMetres = z.object({ id: z.number().int().positive(), metres: num.positive("Metres"), reason: z.string().trim().max(300), version: z.number().int().nonnegative().nullable().optional() });

/** Change the metres a request asks for. Staff may on a request nobody has approved; once the customer approved it needs the owner / partner, the approval is INVALIDATED (kept in the history) and must be given again. Not possible once ordered. */
export async function updateRequestMetres(input: z.input<typeof NewMetres>): Promise<Result<null>> {
  const user = await requireUser();
  if (!(await ready())) return fail("Update the database first (migration 0043)");
  const p = NewMetres.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the metres");
  const d = p.data;
  const rp = reasonProblem(d.reason, "Write why the metres change");
  if (rp) return fail(rp);
  const db = await getDb();
  const t = schema.procurementRequests;
  try {
    await db.transaction(async (tx) => {
      const [r0] = await tx.select().from(t).where(eq(t.id, d.id));
      if (!r0) throw new Error("Request not found");
      await lockUnitGroup(tx, r0.groupKey, r0.supplierId);
      await lockRequest(tx, d.id);
      const [r] = await tx.select().from(t).where(eq(t.id, d.id));
      if (staleVersion(d.version, r.rowVersion)) throw new Error(STALE);
      if (r.poId || r.status === "cancelled") throw new Error("This request is already ordered or cancelled — cancel the purchase order first");
      const m = round2(d.metres);
      if (m === r.metres) throw new Error("That is the metres already asked");
      if (r.customerApprovedAt) {
        if (!can(user.role, "prices")) throw new Error("The customer has approved this request — only the owner or a partner can change its metres (the approval will be withdrawn)");
        const bad = await cancelGuardProblem(tx, r);
        if (bad) throw new Error(bad);
        await tx.insert(schema.procurementApprovals).values({ requestId: r.id, version: r.approvalVersion, event: "invalidated", metres: r.approvedMetres, sellingRate: r.approvedRate, supplierRate: r.supplierRate, reason: `metres changed ${r.metres} → ${m}: ${d.reason.trim()}`, by: user.name });
      }
      await tx.update(t).set({ metres: m, ...(r.customerApprovedAt ? { customerApprovedAt: null, customerApprovedBy: null, approvedMetres: null, approvedRate: null, customerApprovalNote: "Metres changed — ask the customer again" } : {}), updatedAt: new Date() }).where(eq(t.id, d.id));
      await audit(tx, user, "update", "procurement", d.id, `${r.reqNo} metres ${r.metres} → ${m}: ${d.reason.trim()}${r.customerApprovedAt ? " (customer approval invalidated)" : ""}`);
      await refreshSupplyFlags(tx, r.groupKey, r.supplierId);
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not change the metres");
  }
  refresh(d.id);
  return ok(null);
}

const NewPo = z.object({
  requestIds: z.array(z.number().int().positive()).min(1).max(30),
  expectedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected delivery date"),
  /** controlled supplier instructions (codes) — the ONLY extra text a PO carries; free text is not accepted */
  instructions: z.array(z.enum(PO_INSTRUCTION_CODES)).max(8).optional(),
  metres: z.record(z.string(), num.positive()).optional(),
  /** request id → the row_version the screen showed */
  versions: z.record(z.string(), z.number().int().nonnegative()).optional(),
});

/** Purchase order for confirmed, customer-approved requests of ONE supplier. Owner / partner. Every rule is re-checked inside one locked transaction. */
export async function createPo(input: z.input<typeof NewPo>): Promise<Result<{ id: number; poNo: string }>> {
  const user = await requireUser();
  if (!can(user.role, "prices")) return fail("Only the owner or a partner can place a purchase order");
  if (!(await ready())) return fail("Update the database first (migration 0043)");
  const p = NewPo.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the order");
  const d = p.data;
  if (d.expectedDate < today()) return fail("Expected delivery cannot be in the past");
  const db = await getDb();
  const t = schema.procurementRequests;
  try {
    const res = await db.transaction(async (tx) => {
      const first = await tx.select().from(t).where(inArray(t.id, d.requestIds)).orderBy(asc(t.id));
      if (first.length !== d.requestIds.length) throw new Error("A request was not found");
      // lock the whole group × supplier, then read the rows again: nothing below can be stale
      await lockUnitGroup(tx, first[0].groupKey, first[0].supplierId);
      await tx.execute(sql`select id from procurement_requests where id in (${sql.join(d.requestIds.map((i) => sql`${i}`), sql`, `)}) order by id for update`);
      const rows = await tx.select().from(t).where(inArray(t.id, d.requestIds)).orderBy(asc(t.id));
      for (const r of rows) {
        if (staleVersion(d.versions?.[String(r.id)], r.rowVersion)) throw new Error(`${r.reqNo}: ${STALE}`);
        if (r.status === "cancelled") throw new Error(`${r.reqNo} is cancelled`);
        if (r.poId) throw new Error(`${r.reqNo} is already on a purchase order`);
        if (r.status !== "available" && r.status !== "partial") throw new Error(`${r.reqNo}: the supplier has not confirmed it`);
        if (!r.customerApprovedAt || r.approvedMetres == null) throw new Error(`${r.reqNo}: the customer has not approved the quantity and price yet`);
        if (r.supplierRate == null) throw new Error(`${r.reqNo}: no supplier rate`);
      }
      // suppliers are compared by ID only (never by name)
      const sp = poSupplierProblem(rows.map((r) => ({ reqNo: r.reqNo, supplierId: r.supplierId })));
      if (sp) throw new Error(sp);
      const [supplier] = await tx.select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers).where(eq(schema.suppliers.id, rows[0].supplierId!));
      if (!supplier) throw new Error("The supplier is not in the Suppliers list any more");
      // one purchase order = one supplier + ONE order group: quantities of different schools / orders are never combined (no override)
      const gp = poGroupProblem(rows.map((r) => ({ reqNo: r.reqNo, groupKey: r.groupKey })));
      if (gp) throw new Error(gp);
      const group = { key: rows[0].groupKey!, kind: rows[0].groupKind, bulkOrderId: rows[0].bulkOrderId };
      const poNo = `PO-${pad(await nextNumber(tx, "PO"))}`;
      const lines = rows.map((r) => {
        // never more than the customer approved, never more than the supplier's LATEST confirmation
        const cap = Math.min(r.approvedMetres!, r.availableMtr ?? r.approvedMetres!);
        const metres = d.metres?.[String(r.id)] ?? cap;
        if (r.availableMtr != null && metres > r.availableMtr) throw new Error(`${r.reqNo}: the supplier confirmed only ${r.availableMtr} m`);
        if (metres > r.approvedMetres!) throw new Error(`${r.reqNo}: the customer approved ${r.approvedMetres} m — a purchase order cannot be for more`);
        return { requestId: r.id, fabricCode: r.fabricCode, description: r.fabricDesc, catalogueVersionId: r.catalogueVersionId, brandName: r.brandName, catalogueName: r.catalogueName, quality: r.quality, metres, rate: r.supplierRate!, amount: round2(metres * r.supplierRate!) };
      });
      // MOQ — checked against the unit's TOTAL committed quantity (every live PO + every other supplier-confirmed, customer-approved request of this group and supplier),
      // never against this PO alone, so splitting a Bulk Order into several POs cannot bypass it.
      const rules = await activeMoqRules();
      const exRows = await tx.select().from(schema.moqExceptions).where(and(eq(schema.moqExceptions.groupKey, group.key), eq(schema.moqExceptions.supplierId, supplier.id)));
      const committed = await committedLines(tx, group.key, supplier.id, new Map(lines.map((l) => [l.requestId, l.metres])));
      const chk = poMoqCheck(rules, committed, d.requestIds, exRows as MoqException[]);
      if (!chk.ok) {
        const why = chk.blocked.map((u) => `${u.label}: ${moqText(u)}${chk.awaitingOwner.includes(u) ? " (supplier agreement recorded — waiting for the owner's approval)" : ""}`).join("; ");
        throw new Error(chk.notSet.length && !chk.blocked.some((u) => u.status === "short") ? `MOQ Not Set — ${why}` : `Below MOQ — ${why}. A below-MOQ order needs the supplier's agreement AND the owner's approval.`);
      }
      const [po] = await tx
        .insert(schema.procurementPos)
        .values({ poNo, supplierId: supplier.id, supplierName: supplier.name, groupKey: group.key, groupKind: group.kind, bulkOrderId: group.bulkOrderId ?? null, orderDate: today(), expectedDate: d.expectedDate, total: round2(lines.reduce((a, l) => a + l.amount, 0)), instructionCodes: [...new Set(d.instructions ?? [])], createdBy: user.name })
        .returning({ id: schema.procurementPos.id, poNo: schema.procurementPos.poNo });
      await tx.insert(schema.procurementPoLines).values(lines.map((l) => ({ ...l, poId: po.id })));
      // linked only if still free (two people ordering at once: the second finds them taken)
      const taken = await tx.update(t).set({ poId: po.id, updatedAt: new Date() }).where(and(inArray(t.id, d.requestIds), isNull(t.poId))).returning({ id: t.id });
      if (taken.length !== d.requestIds.length) throw new Error("A request was ordered by someone else just now — refresh");
      for (const u of chk.covered) {
        const ex = exRows.find((e) => e.status === "approved" && e.unitKey === u.unitKey);
        if (ex) {
          await tx.update(schema.moqExceptions).set({ poId: po.id, updatedAt: new Date() }).where(eq(schema.moqExceptions.id, ex.id));
          await audit(tx, user, "update", "moq-exception", ex.id, `${poNo} placed below MOQ under exception #${ex.id}: ${u.label} ${u.metres} m of MOQ ${u.moq} m (supplier agreed by ${ex.supplierAgreedBy} via ${ex.supplierAgreedVia}; owner ${ex.ownerDecidedBy})`);
        }
      }
      await refreshSupplyFlags(tx, group.key, supplier.id);
      await audit(tx, user, "create", "purchase-order", po.id, `${poNo} ${supplier.name} (id ${supplier.id}) [${group.key}]: ${lines.map((l) => `${[l.brandName, l.catalogueName, l.quality].filter(Boolean).join(" / ")} ${l.fabricCode} ${l.metres} m`).join(", ")}${d.instructions?.length ? ` · instructions: ${d.instructions.join(", ")}` : ""}`);
      return po;
    });
    refresh();
    revalidatePath("/procurement/pos");
    return ok(res);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not place the order");
  }
}

const Receipt = z.object({
  id: z.number().int().positive(),
  lines: z.array(z.object({ lineId: z.number().int().positive(), metres: num.positive("Metres received") })).min(1).max(60),
  note: z.string().trim().max(300).optional(),
});

/** Record what ARRIVED against a purchase order (each delivery is kept). Anyone signed in — staff record, they do not confirm. The order stays "placed" until the owner / partner confirms the receipt. */
export async function recordReceipt(input: z.input<typeof Receipt>): Promise<Result<null>> {
  const user = await requireUser();
  if (!(await ready())) return fail("Update the database first (migration 0043)");
  const p = Receipt.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the quantities");
  const d = p.data;
  const db = await getDb();
  try {
    await db.transaction(async (tx) => {
      const [po] = await tx.select().from(schema.procurementPos).where(eq(schema.procurementPos.id, d.id)).for("update");
      if (!po) throw new Error("Purchase order not found");
      if (po.status !== "placed") throw new Error(`This purchase order is ${po.status}`);
      const lines = await tx.select().from(schema.procurementPoLines).where(eq(schema.procurementPoLines.poId, po.id)).for("update");
      for (const l of d.lines) {
        const line = lines.find((x) => x.id === l.lineId);
        if (!line) throw new Error("That line is not on this purchase order");
        await tx.insert(schema.procurementReceipts).values({ poId: po.id, poLineId: line.id, metres: l.metres, note: d.note || null, recordedBy: user.name });
        await tx.update(schema.procurementPoLines).set({ receivedMetres: round2(line.receivedMetres + l.metres) }).where(eq(schema.procurementPoLines.id, line.id));
      }
      await tx.update(schema.procurementPos).set({ updatedAt: new Date() }).where(eq(schema.procurementPos.id, po.id));
      await audit(tx, user, "update", "purchase-order", po.id, `${po.poNo} received (recorded, not yet confirmed): ${d.lines.map((l) => `${lines.find((x) => x.id === l.lineId)?.fabricCode} ${l.metres} m`).join(", ")}`);
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not record the receipt");
  }
  refresh();
  revalidatePath(`/procurement/pos/${d.id}`);
  return ok(null);
}

const Confirm = z.object({ id: z.number().int().positive(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), reason: z.string().trim().max(300).optional(), version: z.number().int().nonnegative().nullable().optional() });

/** FINAL confirmation that the fabric of a purchase order arrived — owner / partner only. Every line needs a recorded receipt; where what arrived differs from what was ordered a reason is mandatory. Only now do the requests become "received". */
export async function confirmReceipt(input: z.input<typeof Confirm>): Promise<Result<null>> {
  const user = await requireUser();
  if (!can(user.role, "prices")) return fail("Only the owner or a partner can confirm the receipt — staff record what arrived");
  if (!(await ready())) return fail("Update the database first (migration 0043)");
  const p = Confirm.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the receipt");
  const d = p.data;
  const date = d.date && d.date <= today() ? d.date : today();
  const db = await getDb();
  try {
    await db.transaction(async (tx) => {
      const [po0] = await tx.select().from(schema.procurementPos).where(eq(schema.procurementPos.id, d.id));
      if (!po0) throw new Error("Purchase order not found");
      await lockUnitGroup(tx, po0.groupKey, po0.supplierId);
      await tx.execute(sql`select id from procurement_requests where po_id = ${po0.id} order by id for update`);
      const [po] = await tx.select().from(schema.procurementPos).where(eq(schema.procurementPos.id, d.id)).for("update");
      if (staleVersion(d.version, po.rowVersion)) throw new Error(STALE);
      if (po.status !== "placed") throw new Error(`This purchase order is ${po.status}`);
      // the PO cannot be closed while a shortfall / MOQ-at-risk condition is unresolved (flags are re-derived here, inside the lock)
      await refreshSupplyFlags(tx, po.groupKey, po.supplierId);
      const open = await tx.select({ reqNo: schema.procurementRequests.reqNo, flag: schema.procurementRequests.supplyFlag, note: schema.procurementRequests.supplyFlagNote }).from(schema.procurementRequests).where(and(eq(schema.procurementRequests.poId, po.id), isNotNull(schema.procurementRequests.supplyFlag)));
      if (open.length) throw new Error(`This purchase order cannot be closed yet — unresolved: ${open.map((x) => `${x.reqNo} ${x.flag === "shortfall_on_po" ? "supplier shortfall" : "MOQ at risk"} (${x.note})`).join("; ")}. The owner / partner must resolve it first (amend with the supplier's re-confirmation and the customer's re-approval, or the owner approves going ahead below MOQ with a reason).`);
      const lines = await tx.select().from(schema.procurementPoLines).where(eq(schema.procurementPoLines.poId, po.id));
      const none = lines.filter((l) => !(l.receivedMetres > 0));
      if (none.length) throw new Error(`Nothing is recorded as received for ${none.map((l) => l.fabricCode).join(", ")} — record what arrived first (or amend / cancel that line)`);
      const differs = lines.filter((l) => l.receivedMetres !== l.metres);
      if (differs.length) {
        const rp = reasonProblem(d.reason, `Received quantity differs from the order (${differs.map((l) => `${l.fabricCode}: ordered ${l.metres} m, received ${l.receivedMetres} m`).join("; ")}) — write why`);
        if (rp) throw new Error(rp);
      }
      await tx.update(schema.procurementPos).set({ status: "received", receivedDate: date, receiptConfirmedBy: user.name, receiptConfirmedAt: new Date(), receiptNote: d.reason?.trim() || null, updatedAt: new Date() }).where(eq(schema.procurementPos.id, po.id));
      await tx.update(schema.procurementRequests).set({ receivedAt: new Date(`${date}T12:00:00+05:30`), updatedAt: new Date() }).where(eq(schema.procurementRequests.poId, po.id));
      await refreshSupplyFlags(tx, po.groupKey, po.supplierId);
      await audit(tx, user, "update", "purchase-order", po.id, `${po.poNo} receipt CONFIRMED ${date}: ${lines.map((l) => `${l.fabricCode} ${l.receivedMetres}/${l.metres} m`).join(", ")}${differs.length ? ` — ${d.reason?.trim()}` : ""}`);
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not confirm the receipt");
  }
  refresh();
  revalidatePath(`/procurement/pos/${d.id}`);
  return ok(null);
}

/** Cancel a purchase order (its requests go back to "customer approved"). Owner / partner, with a reason; not once fabric has been recorded as received. */
export async function cancelPo(input: { id: number; reason: string; version?: number | null }): Promise<Result<null>> {
  const user = await requireUser();
  if (!can(user.role, "prices")) return fail("Only the owner or a partner can cancel a purchase order");
  const reason = input.reason?.trim();
  const rp = reasonProblem(reason, "Write why the purchase order is cancelled");
  if (rp) return fail(rp);
  const db = await getDb();
  try {
    await db.transaction(async (tx) => {
      const [po0] = await tx.select().from(schema.procurementPos).where(eq(schema.procurementPos.id, input.id));
      if (!po0) throw new Error("Purchase order not found");
      await lockUnitGroup(tx, po0.groupKey, po0.supplierId);
      await tx.execute(sql`select id from procurement_requests where po_id = ${po0.id} order by id for update`);
      const [po] = await tx.select().from(schema.procurementPos).where(eq(schema.procurementPos.id, input.id)).for("update");
      if (staleVersion(input.version, po.rowVersion)) throw new Error(STALE);
      if (po.status !== "placed") throw new Error(`This purchase order is ${po.status}`);
      const got = await tx.select({ id: schema.procurementPoLines.id }).from(schema.procurementPoLines).where(and(eq(schema.procurementPoLines.poId, po.id), sql`${schema.procurementPoLines.receivedMetres} > 0`));
      if (got.length) throw new Error("Fabric has already been recorded as received against this purchase order — it cannot be cancelled");
      await tx.update(schema.procurementPos).set({ status: "cancelled", cancelledReason: reason, cancelledBy: user.name, cancelledAt: new Date(), updatedAt: new Date() }).where(eq(schema.procurementPos.id, po.id));
      await tx.update(schema.procurementRequests).set({ poId: null, updatedAt: new Date() }).where(eq(schema.procurementRequests.poId, po.id));
      await tx.update(schema.moqExceptions).set({ poId: null, updatedAt: new Date() }).where(eq(schema.moqExceptions.poId, po.id));
      await refreshSupplyFlags(tx, po.groupKey, po.supplierId);
      await audit(tx, user, "update", "purchase-order", po.id, `${po.poNo} cancelled — ${reason}`);
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not cancel");
  }
  refresh();
  revalidatePath(`/procurement/pos/${input.id}`);
  return ok(null);
}

const Amend = z.object({
  lineId: z.number().int().positive(),
  metres: num.positive("New metres"),
  via: z.enum(["WhatsApp", "Phone", "Email", "Visit"]),
  reason: z.string().trim().max(300),
  /** the customer has been told and has re-approved the reduced quantity */
  customerReapproved: z.literal(true, { error: "Tick that the customer re-approved the reduced quantity" }),
  version: z.number().int().nonnegative().nullable().optional(),
});

/**
 * Reduce an ORDERED quantity after the supplier cut its availability. Owner / partner. Needs (1) the supplier's re-confirmation (how it was re-confirmed),
 * (2) the customer's re-approval of the reduced quantity, (3) a reason — all recorded; the old quantity stays in the history. Cannot go above the latest confirmed availability or above the old quantity.
 */
export async function amendPoLine(input: z.input<typeof Amend>): Promise<Result<null>> {
  const user = await requireUser();
  if (!can(user.role, "prices")) return fail("Only the owner or a partner can change an ordered quantity");
  if (!(await ready())) return fail("Update the database first (migration 0043)");
  const p = Amend.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the change");
  const d = p.data;
  const rp = reasonProblem(d.reason, "Write why the ordered quantity changes");
  if (rp) return fail(rp);
  const db = await getDb();
  try {
    const poId = await db.transaction(async (tx) => {
      const [line0] = await tx.select().from(schema.procurementPoLines).where(eq(schema.procurementPoLines.id, d.lineId));
      if (!line0 || line0.requestId == null) throw new Error("Line not found");
      const [r0] = await tx.select().from(schema.procurementRequests).where(eq(schema.procurementRequests.id, line0.requestId));
      await lockUnitGroup(tx, r0.groupKey, r0.supplierId);
      await lockRequest(tx, r0.id);
      const [po] = await tx.select().from(schema.procurementPos).where(eq(schema.procurementPos.id, line0.poId)).for("update");
      if (staleVersion(d.version, po.rowVersion)) throw new Error(STALE);
      if (po.status !== "placed") throw new Error(`This purchase order is ${po.status}`);
      const [line] = await tx.select().from(schema.procurementPoLines).where(eq(schema.procurementPoLines.id, d.lineId)).for("update");
      const [r] = await tx.select().from(schema.procurementRequests).where(eq(schema.procurementRequests.id, r0.id));
      const m = round2(d.metres);
      const avail = r.status === "available" || r.status === "partial" ? (r.availableMtr ?? Infinity) : 0;
      if (m >= line.metres) throw new Error(`An ordered quantity can only be reduced (now ${line.metres} m)`);
      if (m > avail) throw new Error(`The supplier's latest confirmation is ${avail === 0 ? "none" : `${avail} m`} — the order cannot be more than that`);
      if (m < line.receivedMetres) throw new Error(`${line.receivedMetres} m are already recorded as received — the order cannot be less`);
      await tx.insert(schema.procurementPoLineChanges).values({ poLineId: line.id, oldMetres: line.metres, newMetres: m, reason: d.reason.trim(), supplierVia: d.via, by: user.name });
      await tx.update(schema.procurementPoLines).set({ metres: m, amount: round2(m * line.rate) }).where(eq(schema.procurementPoLines.id, line.id));
      const all = await tx.select({ a: schema.procurementPoLines.amount }).from(schema.procurementPoLines).where(eq(schema.procurementPoLines.poId, po.id));
      await tx.update(schema.procurementPos).set({ total: round2(all.reduce((a, x) => a + x.a, 0)), updatedAt: new Date() }).where(eq(schema.procurementPos.id, po.id));
      // the customer's approval is now for the reduced quantity: a new approval version (the old one invalidated, kept)
      const version = r.approvalVersion + 1;
      await tx.insert(schema.procurementApprovals).values({ requestId: r.id, version: r.approvalVersion, event: "invalidated", metres: r.approvedMetres, sellingRate: r.approvedRate, supplierRate: r.supplierRate, reason: `ordered quantity reduced ${line.metres} → ${m} m after the supplier cut availability`, by: user.name });
      await tx.update(schema.procurementRequests).set({ customerApprovedAt: new Date(), customerApprovedBy: user.name, approvedMetres: m, approvalVersion: version, customerApprovalNote: `Re-approved for ${m} m after the supplier reduced availability`, updatedAt: new Date() }).where(eq(schema.procurementRequests.id, r.id));
      await tx.insert(schema.procurementApprovals).values({ requestId: r.id, version, event: "approved", metres: m, sellingRate: r.approvedRate, supplierRate: r.supplierRate, reason: `customer re-approved the reduced quantity (supplier re-confirmed via ${d.via}): ${d.reason.trim()}`, by: user.name });
      await refreshSupplyFlags(tx, r.groupKey, r.supplierId);
      await audit(tx, user, "update", "purchase-order", po.id, `${po.poNo} ${line.fabricCode}: ordered ${line.metres} → ${m} m (supplier re-confirmed via ${d.via}; customer re-approved) — ${d.reason.trim()}`);
      return po.id;
    });
    refresh();
    revalidatePath(`/procurement/pos/${poId}`);
    return ok(null);
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not change the ordered quantity");
  }
}

/** Cancel a request that is not on a purchase order. Staff may cancel a request nobody has approved; once the CUSTOMER approved it, only the owner / partner can (and the approval is withdrawn into the history). A reason is mandatory. */
export async function cancelRequest(input: { id: number; reason: string; version?: number | null }): Promise<Result<null>> {
  const user = await requireUser();
  const reason = input.reason?.trim();
  const rp = reasonProblem(reason, "Write why it is cancelled");
  if (rp) return fail(rp);
  const db = await getDb();
  const t = schema.procurementRequests;
  try {
    await db.transaction(async (tx) => {
      const [r0] = await tx.select().from(t).where(eq(t.id, input.id));
      if (!r0) throw new Error("Request not found");
      await lockUnitGroup(tx, r0.groupKey, r0.supplierId);
      await lockRequest(tx, r0.id);
      const [cur] = await tx.select().from(t).where(eq(t.id, input.id));
      if (staleVersion(input.version, cur.rowVersion)) throw new Error(STALE);
      if (cur.poId) throw new Error("It is on a purchase order — cancel the purchase order first");
      if (cur.status === "cancelled") throw new Error("Already cancelled");
      if (cur.customerApprovedAt && !can(user.role, "prices")) throw new Error("The customer has approved this request — only the owner or a partner can cancel it");
      const bad = await cancelGuardProblem(tx, cur);
      if (bad) throw new Error(bad);
      if (cur.customerApprovedAt) await tx.insert(schema.procurementApprovals).values({ requestId: cur.id, version: cur.approvalVersion, event: "withdrawn", metres: cur.approvedMetres, sellingRate: cur.approvedRate, supplierRate: cur.supplierRate, reason: `request cancelled: ${reason}`, by: user.name });
      await tx.update(t).set({ status: "cancelled", cancelledReason: reason, cancelledBy: user.name, cancelledAt: new Date(), customerApprovedAt: null, customerApprovedBy: null, approvedMetres: null, approvedRate: null, updatedAt: new Date() }).where(eq(t.id, cur.id));
      const exs = cur.groupKey && cur.supplierId != null ? await tx.select({ id: schema.moqExceptions.id }).from(schema.moqExceptions).where(and(eq(schema.moqExceptions.groupKey, cur.groupKey), eq(schema.moqExceptions.supplierId, cur.supplierId), eq(schema.moqExceptions.status, "approved"))) : [];
      await refreshSupplyFlags(tx, cur.groupKey, cur.supplierId);
      await audit(tx, user, "update", "procurement", cur.id, `${cur.reqNo} cancelled${cur.customerApprovedAt ? " (customer-approved)" : ""} — ${reason}${exs.length ? ` (approved below-MOQ exception #${exs.map((x) => x.id).join(", #")} in force for this group)` : ""}`);
    });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Could not cancel");
  }
  refresh(input.id);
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


/* ───────────── MOQ rules (owner) and below-MOQ exceptions ───────────── */

const isOwner = (u: { role: string | null }) => u.role === "owner";

const RuleIn = z.object({
  id: z.number().int().positive().optional(),
  supplierId: z.number().int().positive(),
  scope: z.enum(SCOPES as [string, ...string[]]),
  brandName: z.string().trim().max(80).nullable().optional(),
  catalogueVersionId: z.number().int().positive().nullable().optional(),
  quality: z.string().trim().max(120).nullable().optional(),
  fabricCode: z.string().trim().max(60).nullable().optional(),
  basis: z.enum(["per_shade", "per_quality"]),
  minMetres: num.positive("Minimum metres").nullable().optional(),
  /** the supplier confirmed there is NO minimum — owner records who/how/when and the evidence */
  noMoqRequired: z.boolean().optional(),
  noMoqBy: z.string().trim().max(80).nullable().optional(),
  noMoqVia: z.enum(["WhatsApp", "Phone", "Email", "Visit"]).nullable().optional(),
  noMoqOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
  noMoqEvidence: z.string().trim().max(600).nullable().optional(),
  note: z.string().trim().max(300).nullable().optional(),
  active: z.boolean().optional(),
});

/** Add or change a supplier's MOQ rule — the supplier's REAL terms, entered by the owner. No rule = "MOQ Not Set". Owner only; every change audited. */
export async function saveMoqRule(input: z.input<typeof RuleIn>): Promise<Result<{ id: number }>> {
  const user = await requireUser();
  if (!isOwner(user)) return fail("Only the owner can set MOQ rules");
  if (!(await ready())) return fail("Update the database first (migration 0041)");
  const p = RuleIn.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the rule");
  const d = p.data;
  const need: Record<string, string[]> = { supplier: [], brand: ["brandName"], catalogue: ["catalogueVersionId"], quality: ["catalogueVersionId", "quality"], code: ["catalogueVersionId", "quality", "fabricCode"] };
  for (const f of need[d.scope]) if (!(d as Record<string, unknown>)[f]) return fail(`A ${d.scope} rule needs: ${need[d.scope].join(", ")}`);
  if (d.scope === "code" && d.basis !== "per_shade") return fail("A rule for one code is per shade");
  const noMoq = d.noMoqRequired === true;
  if (noMoq) {
    if (!d.noMoqBy || d.noMoqBy.length < 2) return fail("No MOQ required: who at the supplier confirmed it?");
    if (!d.noMoqVia) return fail("No MOQ required: how did the supplier confirm (WhatsApp / Phone / Email / Visit)?");
    if (!d.noMoqOn) return fail("No MOQ required: the date of the supplier's confirmation");
    if (!d.noMoqEvidence || d.noMoqEvidence.length < 10) return fail("No MOQ required: write the supplier's words / message reference (at least 10 characters)");
  } else if (d.minMetres == null) return fail("Minimum metres is required (or record that the supplier confirmed no MOQ)");
  const db = await getDb();
  const m = schema.moqRules;
  const [sup] = await db.select({ name: schema.suppliers.name }).from(schema.suppliers).where(eq(schema.suppliers.id, d.supplierId));
  if (!sup) return fail("That supplier is not in the Suppliers list");
  const vals = { supplierId: d.supplierId, scope: d.scope, brandName: d.scope === "brand" ? d.brandName! : null, catalogueVersionId: ["catalogue", "quality", "code"].includes(d.scope) ? d.catalogueVersionId! : null, quality: ["quality", "code"].includes(d.scope) ? d.quality! : null, fabricCode: d.scope === "code" ? d.fabricCode! : null, basis: d.basis, minMetres: noMoq ? null : d.minMetres!, noMoqRequired: noMoq, noMoqConfirmedBy: noMoq ? d.noMoqBy! : null, noMoqConfirmedVia: noMoq ? d.noMoqVia! : null, noMoqConfirmedOn: noMoq ? d.noMoqOn! : null, noMoqEvidence: noMoq ? d.noMoqEvidence! : null, note: d.note || null, active: d.active ?? true };
  const what = (x: { minMetres: number | null; noMoqRequired: boolean }) => (x.noMoqRequired ? "NO MOQ required" : `${x.minMetres} m`);
  if (d.id) {
    const [old] = await db.select().from(m).where(eq(m.id, d.id));
    if (!old) return fail("Rule not found");
    await db.update(m).set({ ...vals, updatedBy: user.name, updatedAt: new Date() }).where(eq(m.id, d.id));
    await audit(db, user, "update", "moq-rule", d.id, `${sup.name}: ${old.scope} rule ${what(old)} ${old.basis}${old.active ? "" : " (inactive)"} → ${vals.scope} ${what(vals)} ${vals.basis}${vals.active ? "" : " (inactive)"}${noMoq ? ` — supplier confirmation: ${vals.noMoqConfirmedBy} via ${vals.noMoqConfirmedVia} on ${vals.noMoqConfirmedOn}: ${vals.noMoqEvidence}` : ""}`);
    revalidatePath("/procurement/moq");
    return ok({ id: d.id });
  }
  const dup = await db.select({ id: m.id }).from(m).where(and(eq(m.supplierId, vals.supplierId), eq(m.scope, vals.scope), eq(m.active, true), vals.brandName ? eq(m.brandName, vals.brandName) : isNull(m.brandName), vals.catalogueVersionId ? eq(m.catalogueVersionId, vals.catalogueVersionId) : isNull(m.catalogueVersionId), vals.quality ? eq(m.quality, vals.quality) : isNull(m.quality), vals.fabricCode ? eq(m.fabricCode, vals.fabricCode) : isNull(m.fabricCode)));
  if (dup.length) return fail("There is already an active rule for exactly this — change that one");
  const [row] = await db.insert(m).values({ ...vals, createdBy: user.name, updatedBy: user.name }).returning({ id: m.id });
  await audit(db, user, "create", "moq-rule", row.id, `${sup.name}: ${vals.scope} rule ${what(vals)} ${vals.basis}${noMoq ? ` — supplier confirmation: ${vals.noMoqConfirmedBy} via ${vals.noMoqConfirmedVia} on ${vals.noMoqConfirmedOn}: ${vals.noMoqEvidence}` : ""}`);
  revalidatePath("/procurement/moq");
  return ok(row);
}

/** Delete a supplier's MOQ rule — owner only, with the old values written to the audit log. Units it covered become "MOQ Not Set" (purchase orders blocked until a rule is recorded again). */
export async function deleteMoqRule(input: { id: number }): Promise<Result<null>> {
  const user = await requireUser();
  if (!isOwner(user)) return fail("Only the owner can delete MOQ rules");
  if (!(await ready())) return fail("Update the database first (migration 0042)");
  const db = await getDb();
  const m = schema.moqRules;
  const [old] = await db.select().from(m).where(eq(m.id, input.id));
  if (!old) return fail("Rule not found");
  const [sup] = await db.select({ name: schema.suppliers.name }).from(schema.suppliers).where(eq(schema.suppliers.id, old.supplierId));
  await db.delete(m).where(eq(m.id, old.id));
  await audit(db, user, "delete", "moq-rule", old.id, `${sup?.name ?? old.supplierId}: deleted ${old.scope} rule ${old.noMoqRequired ? "NO MOQ required" : `${old.minMetres} m`} ${old.basis}${old.active ? "" : " (inactive)"} brand=${old.brandName ?? "-"} catalogue=${old.catalogueVersionId ?? "-"} quality=${old.quality ?? "-"} code=${old.fabricCode ?? "-"}`);
  revalidatePath("/procurement/moq");
  return ok(null);
}

const Agreement = z.object({
  requestId: z.number().int().positive(),
  agreedMetres: num.positive("Metres the supplier agreed to supply"),
  agreedBy: z.string().trim().min(2, "Who at the supplier agreed?").max(80),
  via: z.enum(["WhatsApp", "Phone", "Email", "Visit"]),
  on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Date of the supplier's agreement"),
  evidence: z.string().trim().min(10, "Write the supplier's words / message reference (at least 10 characters)").max(600),
  /** only when a purchase order already exists: why the order goes ahead below MOQ, and that the customer re-approved */
  reason: z.string().trim().max(300).optional(),
  customerReapproved: z.boolean().optional(),
});

/** Record the SUPPLIER'S explicit agreement to supply below the MOQ, with evidence. This alone does not allow the order — the owner must also approve. Owner / partner. */
export async function recordMoqAgreement(input: z.input<typeof Agreement>): Promise<Result<{ id: number }>> {
  const user = await requireUser();
  if (!can(user.role, "prices")) return fail("Only the owner or a partner can record the supplier's agreement");
  if (!(await ready())) return fail("Update the database first (migration 0041)");
  const p = Agreement.safeParse(input);
  if (!p.success) return fail(p.error.issues[0]?.message ?? "Check the agreement");
  const d = p.data;
  const db = await getDb();
  const t = schema.procurementRequests;
  const [r] = await db.select().from(t).where(eq(t.id, d.requestId));
  if (!r) return fail("Request not found");
  if (r.groupKind !== "bulk" || !r.groupKey || r.supplierId == null) return fail("Only a school Bulk Order request with a supplier has an MOQ");
  const lines = await committedLines(db, r.groupKey, r.supplierId);
  const mine = lines.find((l) => l.requestId === r.id)!;
  if (!(mine.metres > 0)) return fail("Only a quantity the supplier has confirmed AND the customer has approved counts towards MOQ — get both first");
  const rules = await activeMoqRules();
  const rule = resolveRule(rules, mine);
  if (!rule) return fail("MOQ is not set for this fabric — the owner records the supplier's MOQ (or that the supplier confirmed no MOQ) first");
  if (rule.noMoq) return fail("The supplier confirmed there is no minimum for this fabric — no exception is needed");
  const unit = evaluateUnits(rules, lines).find((u) => u.requestIds.includes(r.id));
  // an exception is for a unit below its MOQ — or one at/above it that already has a purchase order and is to be reduced below it (a cancellation)
  if (!unit || !(unit.status === "short" || (unit.status === "met" && unit.hasPo))) return fail("This fabric is not below its MOQ");
  if (d.agreedMetres >= (unit.moq ?? 0)) return fail("The agreed quantity must be below the MOQ — otherwise no exception is needed");
  const afterPo = !!unit.hasPo;
  if (afterPo) {
    const rp = reasonProblem(d.reason, "A purchase order already exists — write why it goes ahead below MOQ");
    if (rp) return fail(rp);
    if (d.customerReapproved !== true) return fail("A purchase order already exists — confirm that the customer was told and re-approved the reduced quantity");
  }
  try {
    const [row] = await db.insert(schema.moqExceptions).values({ groupKey: r.groupKey, bulkOrderId: r.bulkOrderId, supplierId: r.supplierId, unitKey: unit.unitKey, unitLabel: unit.label, ruleId: rule.id, moqMetres: unit.moq!, agreedMetres: d.agreedMetres, supplierAgreedBy: d.agreedBy, supplierAgreedVia: d.via, supplierAgreedOn: d.on, supplierEvidence: d.evidence, afterPo, reason: afterPo ? d.reason!.trim() : null, customerReapproved: afterPo, recordedBy: user.name }).returning({ id: schema.moqExceptions.id });
    await audit(db, user, "create", "moq-exception", row.id, `${r.reqNo} ${r.groupKey}: ${unit.label} — supplier agreed ${d.agreedMetres} m (MOQ ${unit.moq} m), ${d.agreedBy} via ${d.via} on ${d.on}; waiting for the owner${afterPo ? `; AFTER a purchase order — reason: ${d.reason!.trim()}; customer re-approved` : ""}`);
    refresh(r.id);
    return ok(row);
  } catch (e) {
    if (/moq_exceptions_open_idx/.test(String((e as { message?: string }).message) + String((e as { cause?: { message?: string } }).cause?.message))) return fail("An exception for this order group and fabric is already open");
    throw e;
  }
}

/** The OWNER approves or rejects a recorded supplier agreement (approval is impossible before the agreement is recorded). Owner only. */
export async function decideMoqException(input: { id: number; approve: boolean; note?: string }): Promise<Result<null>> {
  const user = await requireUser();
  if (!isOwner(user)) return fail("Only the owner can approve a below-MOQ order");
  const db = await getDb();
  const e = schema.moqExceptions;
  const [ex] = await db.select().from(e).where(eq(e.id, input.id));
  if (!ex) return fail("Exception not found");
  if (ex.status !== "agreement_recorded") return fail(`This exception is already ${ex.status}`);
  const note = input.note?.trim();
  if (!input.approve && !note) return fail("Write why it is rejected");
  if (input.approve && ex.afterPo) { const rp = reasonProblem(note, "A purchase order already exists — write the owner's reason for approving it below MOQ"); if (rp) return fail(rp); }
  await db.update(e).set({ status: input.approve ? "approved" : "rejected", ownerDecidedBy: user.name, ownerDecidedAt: new Date(), ownerNote: note || null, updatedAt: new Date() }).where(eq(e.id, ex.id));
  await refreshSupplyFlags(db, ex.groupKey, ex.supplierId);
  await audit(db, user, "update", "moq-exception", ex.id, `${ex.unitLabel} (${ex.groupKey}): owner ${input.approve ? "approved" : "rejected"} supplying ${ex.agreedMetres} m below MOQ ${ex.moqMetres} m${note ? ` — ${note}` : ""}`);
  revalidatePath("/procurement");
  return ok(null);
}

/** Withdraw an exception that has not been used on a purchase order. Owner. */
export async function voidMoqException(input: { id: number; reason: string }): Promise<Result<null>> {
  const user = await requireUser();
  if (!isOwner(user)) return fail("Only the owner can withdraw an exception");
  const reason = input.reason?.trim();
  if (!reason) return fail("Write why");
  const db = await getDb();
  const e = schema.moqExceptions;
  const [ex] = await db.select().from(e).where(eq(e.id, input.id));
  if (!ex) return fail("Exception not found");
  if (ex.poId) return fail("It is on a purchase order — cancel the purchase order first");
  if (ex.status === "void" || ex.status === "rejected") return fail(`This exception is already ${ex.status}`);
  if (ex.status === "approved" && ex.afterPo) {
    // an approval that let a purchase order be closed is part of the record: it cannot be withdrawn afterwards
    const closed = await db.select({ id: schema.procurementPos.id }).from(schema.procurementPos).where(and(eq(schema.procurementPos.groupKey, ex.groupKey), eq(schema.procurementPos.supplierId, ex.supplierId), eq(schema.procurementPos.status, "received")));
    if (closed.length) return fail("A purchase order of this group was closed on the strength of this approval — it can no longer be withdrawn");
  }
  // the original decision (who / when / the owner's words) is KEPT; the withdrawal is added to the note
  const note = `${ex.ownerNote ? `${ex.ownerNote} — ` : ""}withdrawn by ${user.name}: ${reason}`;
  await db.update(e).set({ status: "void", ownerNote: note, ...(ex.ownerDecidedBy ? {} : { ownerDecidedBy: user.name, ownerDecidedAt: new Date() }), updatedAt: new Date() }).where(eq(e.id, ex.id));
  await refreshSupplyFlags(db, ex.groupKey, ex.supplierId);
  await audit(db, user, "update", "moq-exception", ex.id, `${ex.unitLabel} (${ex.groupKey}): withdrawn — ${reason}`);
  revalidatePath("/procurement");
  return ok(null);
}

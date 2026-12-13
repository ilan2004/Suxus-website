"use server";

import { revalidatePath } from "next/cache";
import { and, asc, desc, eq, gt, max, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { col, fabricsExt } from "@/lib/db/ext";
import { features } from "@/lib/db/features";
import { requireUser, type Session } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { nextNumber, pad, nextDocNo } from "@/lib/numbering";
import { postCash, removeCash } from "@/lib/cashbook";
import { intlOrAsTyped } from "@/lib/phone";
import { selfWearerId } from "@/lib/wearer-db";
import { round2, today } from "@/lib/utils";
import { CO_ORDER_STATUSES, CO_STAFF_STATUSES, isCut, rollUpStatus, tagNoFor } from "@/lib/corporate";
import { fail, ok, optId, optText, reqDate, zodError, type Result } from "./util";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tx = any;
const c = (x: unknown) => x as never;
const { corporateOrders: CO, corporateStaff: CS, embroideredPieces: EP, corporatePayments: CP } = schema;
const NOT_YET = "Corporate orders are not available yet — the database update for them has not run";

function refresh(orderId?: number) {
  revalidatePath("/corporate");
  revalidatePath("/corporate/pending");
  revalidatePath("/corporate/embroidery");
  if (orderId) revalidatePath(`/corporate/${orderId}`);
}

/* ───── Order (company) ───── */

const OrderInput = z.object({
  id: z.number().int().positive().optional(),
  date: reqDate,
  companyName: z.string().trim().min(2, "Enter the company name"),
  clientBrand: optText,
  contactPerson: optText,
  contactPhone: optText,
  billingAddress: optText,
  gstin: optText,
  item: z.string().trim().min(1, "Enter the item"),
  rate: z.coerce.number<number>().min(0, "Rate cannot be negative"),
  fabricId: optId,
  metresPerPiece: z.coerce.number<number>().min(0).max(20, "Metres per piece looks too large"),
  embroideryCode: optText,
  /** ₹ per embroidered logo piece on the company bill */
  logoRate: z.coerce.number<number>().min(0, "Logo charge cannot be negative").default(40),
  discountType: z.enum(["amount", "percent"]).default("amount"),
  discountValue: z.coerce.number<number>().min(0, "Discount cannot be negative").default(0),
  deliveryDate: optText,
  remarks: optText,
});
export type CorporateOrderInput = z.input<typeof OrderInput>;

export async function saveCorporateOrder(input: CorporateOrderInput): Promise<Result<{ id: number; orderNo: string }>> {
  const user = await requireUser();
  if (!(await features()).corporate) return fail(NOT_YET);
  const parsed = OrderInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const { id, ...d } = parsed.data;
  if (d.deliveryDate && !/^\d{4}-\d{2}-\d{2}$/.test(d.deliveryDate)) return fail("Enter a valid delivery date");
  if (d.discountType === "percent" && d.discountValue > 100) return fail("Discount cannot be more than 100%");
  const db = await getDb();
  let fabricCode: string | null = null;
  if (d.fabricId) {
    const [f] = await db.select({ code: schema.fabrics.code }).from(schema.fabrics).where(eq(schema.fabrics.id, d.fabricId));
    if (!f) return fail("That fabric is not in Fabric Stock");
    fabricCode = f.code;
  }
  const values = {
    ...d,
    contactPhone: intlOrAsTyped(d.contactPhone),
    gstin: d.gstin?.toUpperCase() ?? null,
    fabricId: d.fabricId ?? null,
    fabricCode,
    rate: round2(d.rate),
    logoRate: round2(d.logoRate),
    discountValue: round2(d.discountValue),
    metresPerPiece: round2(d.metresPerPiece),
    deliveryDate: d.deliveryDate || null,
  };
  const res = await db.transaction(async (tx: Tx) => {
    if (id) {
      const [old] = await tx.select().from(CO).where(eq(CO.id, id)).for("update");
      if (!old) return { error: "Order not found" };
      // Fabric already cut stays as it was taken; only garments cut from now on use the new fabric / metres
      const [row] = await tx.update(CO).set(values).where(eq(CO.id, id)).returning({ id: CO.id, orderNo: CO.orderNo });
      if (old.companyName !== values.companyName && old.customerId)
        await tx.update(schema.customers).set({ name: values.companyName }).where(eq(schema.customers.id, old.customerId));
      await audit(tx, user, "update", "corporate_order", id, `${row.orderNo} ${values.companyName}`);
      return row;
    }
    let orderNo = "";
    for (let i = 0; i < 5; i++) {
      orderNo = `CO-${pad(await nextNumber(tx, "CO"))}`;
      const [taken] = await tx.select({ id: CO.id }).from(CO).where(eq(CO.orderNo, orderNo));
      if (!taken) break;
    }
    const [row] = await tx
      .insert(CO)
      .values({ ...values, orderNo, createdBy: user.name })
      .returning({ id: CO.id, orderNo: CO.orderNo });
    await audit(tx, user, "create", "corporate_order", row.id, `${row.orderNo} ${values.companyName}`);
    return row;
  });
  if ("error" in res) return fail(String(res.error));
  refresh(res.id);
  return ok(res);
}

export async function setCorporateOrderStatus(id: number, status: string): Promise<Result<null>> {
  const user = await requireUser();
  if (!(CO_ORDER_STATUSES as readonly string[]).includes(status)) return fail("Unknown status");
  const db = await getDb();
  const [row] = await db.update(CO).set({ status }).where(eq(CO.id, id)).returning({ orderNo: CO.orderNo });
  if (!row) return fail("Order not found");
  await audit(db, user, "update", "corporate_order", id, `${row.orderNo} → ${status}`);
  refresh(id);
  return ok(null);
}

export async function deleteCorporateOrder(id: number): Promise<Result<null>> {
  const user = await requireUser({ can: "delete" });
  const db = await getDb();
  const res = await db.transaction(async (tx: Tx) => {
    const [o] = await tx.select().from(CO).where(eq(CO.id, id)).for("update");
    if (!o) return { error: "Order not found" };
    const [cut] = await tx
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(CS)
      .where(and(eq(CS.corporateOrderId, id), sql`${c(CS.cutMetres)} is not null or ${c(CS.cutEmbQty)} is not null`));
    if (cut.n > 0)
      return {
        error: `${cut.n} garment(s) are already cut — move them back from Cut first, so the fabric and logo pieces go back to stock`,
      };
    const pays = await tx.select({ id: CP.id }).from(CP).where(eq(CP.corporateOrderId, id));
    if (pays.length) return { error: "This order has payments — delete the payments first" };
    await tx.delete(CO).where(eq(CO.id, id));
    await audit(tx, user, "delete", "corporate_order", id, `${o.orderNo} ${o.companyName}`);
    return { ok: true };
  });
  if ("error" in res) return fail(String(res.error));
  refresh();
  return ok(null);
}

/* ───── The company as a customer; each staff member as a wearer under it ───── */

async function companyCustomerId(
  tx: Tx,
  o: {
    id: number;
    companyName: string;
    contactPhone: string | null;
    customerId: number | null;
  },
) {
  if (o.customerId) {
    const [cu] = await tx.select({ id: schema.customers.id }).from(schema.customers).where(eq(schema.customers.id, o.customerId));
    if (cu) return cu.id as number;
  }
  // The same company on an earlier corporate order → the same customer (so its people's measurements are together)
  const [prev] = await tx
    .select({ id: CO.customerId })
    .from(CO)
    .where(and(eq(sql`lower(${c(CO.companyName)})`, o.companyName.toLowerCase()), ne(CO.id, o.id), sql`${c(CO.customerId)} is not null`))
    .orderBy(desc(CO.id))
    .limit(1);
  let customerId = prev?.id as number | undefined;
  if (!customerId) {
    const code = await nextDocNo(tx, "C");
    const [cu] = await tx
      .insert(schema.customers)
      .values({
        code,
        name: o.companyName,
        phone: o.contactPhone,
        type: "Institution",
        firstVisit: today(),
        remarks: "Corporate orders — staff are measured as people under this customer",
      })
      .returning({ id: schema.customers.id });
    customerId = cu.id as number;
  }
  await tx.update(CO).set({ customerId }).where(eq(CO.id, o.id));
  return customerId;
}

/** The wearer for this person: the one his phone number had on an earlier corporate order (his old measurements),
 *  otherwise a new wearer under the company. */
async function wearerForStaff(
  tx: Tx,
  customerId: number,
  s: {
    name: string;
    phone: string | null;
    designation: string | null;
    staffId?: number;
  },
) {
  if (s.phone) {
    const [prev] = await tx
      .select({ wearerId: CS.wearerId })
      .from(CS)
      .innerJoin(schema.wearers, eq(schema.wearers.id, CS.wearerId))
      .where(and(eq(CS.phone, s.phone), s.staffId ? ne(CS.id, s.staffId) : undefined))
      .orderBy(desc(CS.id))
      .limit(1);
    if (prev?.wearerId) return { wearerId: prev.wearerId as number, reused: true, foundAs: "an earlier corporate order" };
    // Already one of our customers (came for his own stitching before): use his own record, so his earlier
    // measurements come with him and he is not entered twice
    const [cu] = await tx
      .select({ id: schema.customers.id, code: schema.customers.code, name: schema.customers.name })
      .from(schema.customers)
      .where(and(ne(schema.customers.id, customerId), sql`(${c(schema.customers.phone)} = ${s.phone} or ${c(schema.customers.altPhone)} = ${s.phone})`))
      .orderBy(asc(schema.customers.id))
      .limit(1);
    if (cu) return { wearerId: await selfWearerId(tx, cu.id), reused: true, foundAs: `Customers (${cu.code} ${cu.name})` };
  }
  const note = [s.phone ? `Phone ${s.phone}` : null, s.designation].filter(Boolean).join(" · ") || null;
  const [w] = await tx.insert(schema.wearers).values({ customerId, name: s.name, relation: "Other", note }).returning({ id: schema.wearers.id });
  return { wearerId: w.id as number, reused: false, foundAs: null as string | null };
}

/* ───── Staff ───── */

const StaffInput = z.object({
  id: z.number().int().positive().optional(),
  corporateOrderId: z.number().int().positive(),
  staffName: z.string().trim().min(2, "Enter the name"),
  phone: optText,
  designation: optText,
  item: optText,
  qty: z.coerce.number<number>().int().min(1, "At least 1").max(20, "Too many"),
  remarks: optText,
  /** picked from Customers in the dialog: use that customer's own record and measurements */
  existingCustomerId: optId,
});
export type CorporateStaffInput = z.input<typeof StaffInput>;

export async function saveCorporateStaff(input: CorporateStaffInput): Promise<
  Result<{
    id: number;
    wearerId: number | null;
    customerId: number | null;
    reused: boolean;
    foundAs: string | null;
    tagNo: string;
  }>
> {
  const user = await requireUser();
  if (!(await features()).corporate) return fail(NOT_YET);
  const parsed = StaffInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const d = parsed.data;
  const phone = intlOrAsTyped(d.phone);
  const db = await getDb();
  const res = await db.transaction(async (tx: Tx) => {
    const [o] = await tx.select().from(CO).where(eq(CO.id, d.corporateOrderId)).for("update");
    if (!o) return { error: "Order not found" };
    if (phone) {
      const [dup] = await tx
        .select({ name: CS.staffName })
        .from(CS)
        .where(and(eq(CS.corporateOrderId, o.id), eq(CS.phone, phone), d.id ? ne(CS.id, d.id) : undefined));
      if (dup)
        return {
          error: `${dup.name} on this order already has that phone number`,
        };
    }
    const customerId = await companyCustomerId(tx, o);
    if (d.id) {
      const [old] = await tx
        .select()
        .from(CS)
        .where(and(eq(CS.id, d.id), eq(CS.corporateOrderId, o.id)))
        .for("update");
      if (!old) return { error: "Staff member not found" };
      if (isCut(old.status) && d.qty !== old.qty)
        return {
          error: "His garment is already cut — move him back to Measured before changing the quantity",
        };
      let wearerId = old.wearerId as number | null;
      let reused = false;
      let foundAs: string | null = null;
      if (!wearerId)
        ({ wearerId, reused, foundAs } = await wearerForStaff(tx, customerId, {
          name: d.staffName,
          phone,
          designation: d.designation ?? null,
          staffId: old.id,
        }));
      else
        await tx
          .update(schema.wearers)
          .set({
            name: d.staffName,
            note: [phone ? `Phone ${phone}` : null, d.designation].filter(Boolean).join(" · ") || null,
          })
          .where(eq(schema.wearers.id, wearerId));
      await tx
        .update(CS)
        .set({
          staffName: d.staffName,
          phone,
          designation: d.designation,
          item: d.item || o.item,
          qty: d.qty,
          remarks: d.remarks,
          wearerId,
        })
        .where(eq(CS.id, old.id));
      await audit(tx, user, "update", "corporate_staff", old.id, `${o.orderNo} ${d.staffName}`);
      return { id: old.id, wearerId, customerId, reused, foundAs, tagNo: old.tagNo };
    }
    const [m] = await tx
      .select({ n: max(CS.slNo) })
      .from(CS)
      .where(eq(CS.corporateOrderId, o.id));
    const slNo = (m?.n ?? 0) + 1;
    const tagNo = tagNoFor(o.orderNo, slNo);
    let picked: { wearerId: number; reused: boolean; foundAs: string | null } | null = null;
    if (d.existingCustomerId) {
      const [cu] = await tx
        .select({ id: schema.customers.id, code: schema.customers.code, name: schema.customers.name })
        .from(schema.customers)
        .where(eq(schema.customers.id, d.existingCustomerId));
      if (!cu) return { error: "That customer was not found" };
      picked = { wearerId: await selfWearerId(tx, cu.id), reused: true, foundAs: `Customers (${cu.code} ${cu.name})` };
    }
    const { wearerId, reused, foundAs } =
      picked ??
      (await wearerForStaff(tx, customerId, {
        name: d.staffName,
        phone,
        designation: d.designation ?? null,
      }));
    const [row] = await tx
      .insert(CS)
      .values({
        corporateOrderId: o.id,
        slNo,
        staffName: d.staffName,
        phone,
        designation: d.designation,
        item: d.item || o.item,
        qty: d.qty,
        tagNo,
        remarks: d.remarks,
        wearerId,
      })
      .returning({ id: CS.id });
    await audit(tx, user, "create", "corporate_staff", row.id, `${o.orderNo} ${d.staffName} (${tagNo})`);
    return { id: row.id, wearerId, customerId, reused, foundAs, tagNo };
  });
  if ("error" in res) return fail(String(res.error));
  refresh(d.corporateOrderId);
  return ok(
    res as {
      id: number;
      wearerId: number | null;
      customerId: number | null;
      reused: boolean;
      foundAs: string | null;
      tagNo: string;
    },
  );
}

/* ───── Stock: fabric (a stock adjustment that names the order) and embroidered logo pieces ───── */

/** Same rule as Fabric Stock → Adjust: Bought changes by the metres, Balance = Bought − Sold, cost / metre unchanged. */
async function moveFabric(tx: Tx, user: Session, fabricId: number, metres: number, reason: string) {
  const [f] = await tx
    .select({
      id: schema.fabrics.id,
      code: schema.fabrics.code,
      purchaseMtr: schema.fabrics.purchaseMtr,
      costPerMtr: schema.fabrics.costPerMtr,
      openingMtr: col.fabricOpeningMtr,
    })
    .from(schema.fabrics)
    .where(eq(schema.fabrics.id, fabricId))
    .for("update");
  if (!f) throw new Error("The order's fabric is no longer in Fabric Stock");
  const [s] = await tx
    .select({
      sold: sql<number>`coalesce(sum(${c(schema.saleItems.metres)}),0)`.mapWith(Number),
    })
    .from(schema.saleItems)
    .innerJoin(schema.sales, eq(schema.sales.id, schema.saleItems.saleId))
    .where(and(eq(schema.saleItems.fabricId, fabricId), eq(schema.sales.cancelled, false)));
  const sold = round2(s.sold);
  const balanceBefore = round2(f.purchaseMtr - sold);
  const boughtAfter = round2(f.purchaseMtr + metres);
  const balanceAfter = round2(boughtAfter - sold);
  if (metres < 0 && balanceAfter < 0)
    throw new UserError(`Only ${balanceBefore} m of ${f.code} is in stock — ${-metres} m is needed. Add the stock in Fabric Stock first.`);
  if (f.openingMtr == null) await tx.update(fabricsExt).set({ openingMtr: f.purchaseMtr, openingCostPerMtr: f.costPerMtr }).where(eq(fabricsExt.id, f.id));
  await tx.update(schema.fabrics).set({ purchaseMtr: boughtAfter, updatedAt: new Date() }).where(eq(schema.fabrics.id, f.id));
  await tx.insert(schema.fabricStockMoves).values({
    fabricId: f.id,
    kind: "adjust",
    date: today(),
    metres: round2(metres),
    remarks: reason,
    boughtAfter,
    balanceAfter,
    rateBefore: f.costPerMtr,
    rateAfter: f.costPerMtr,
    createdBy: user.name,
  });
  await audit(tx, user, "update", "fabric", f.id, `${f.code}: stock ${metres > 0 ? "+" : ""}${round2(metres)} m — ${reason}`);
  return { code: f.code as string, balanceAfter };
}

class UserError extends Error {}

/** Takes the logo pieces from the oldest batch of that design that still has them. Returns what was taken. */
async function takeEmbroidery(tx: Tx, design: string, qty: number) {
  const batches = await tx
    .select({
      id: EP.id,
      left: sql<number>`${c(EP.qtyReceived)} - ${c(EP.qtyUsed)}`.mapWith(Number),
    })
    .from(EP)
    .where(and(eq(sql`lower(${c(EP.designCode)})`, design.toLowerCase()), gt(sql`${c(EP.qtyReceived)} - ${c(EP.qtyUsed)}`, 0)))
    .orderBy(asc(EP.date), asc(EP.id))
    .for("update");
  const b = batches.find((x: { left: number }) => x.left >= qty) ?? batches[0];
  if (!b) return { batchId: null, taken: 0 };
  const taken = Math.min(qty, b.left);
  await tx
    .update(EP)
    .set({ qtyUsed: sql`${c(EP.qtyUsed)} + ${taken}` })
    .where(eq(EP.id, b.id));
  return { batchId: b.id as number, taken };
}

/* ───── Per-person status ───── */

const StatusInput = z.object({
  staffId: z.number().int().positive(),
  status: z.enum(CO_STAFF_STATUSES),
  /** Collected: who took it (the staff member himself unless someone else came) */
  collectedBy: optText,
  date: reqDate.optional(),
});

export async function setCorporateStaffStatus(input: z.input<typeof StatusInput>): Promise<Result<{ warnings: string[]; orderStatus: string }>> {
  const user = await requireUser();
  if (!(await features()).corporate) return fail(NOT_YET);
  const parsed = StatusInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const d = parsed.data;
  const on = d.date ?? today();
  const db = await getDb();
  let orderId = 0;
  try {
    const res = await db.transaction(async (tx: Tx) => {
      const [s] = await tx.select().from(CS).where(eq(CS.id, d.staffId)).for("update");
      if (!s) throw new UserError("Staff member not found");
      orderId = s.corporateOrderId;
      const [o] = await tx.select().from(CO).where(eq(CO.id, s.corporateOrderId)).for("update");
      const warnings: string[] = [];
      const taken = s.cutMetres != null || s.cutEmbQty != null;
      const patch: Record<string, unknown> = { status: d.status };

      if (isCut(d.status) && !taken) {
        // Cut now: fabric and the embroidered logo piece leave stock
        const metres = round2((o.metresPerPiece ?? 0) * s.qty);
        if (o.fabricId && metres > 0) {
          const m = await moveFabric(tx, user, o.fabricId, -metres, `${o.orderNo} · cut for ${s.staffName} (${s.tagNo})`);
          patch.cutFabricId = o.fabricId;
          patch.cutMetres = metres;
          if (m.balanceAfter < 5) warnings.push(`${m.code}: only ${m.balanceAfter} m left`);
        } else {
          patch.cutMetres = 0;
          warnings.push(
            o.fabricId ? "Metres per piece is 0 on the order — no fabric was taken off stock" : "No fabric chosen on the order — no fabric was taken off stock",
          );
        }
        if (o.embroideryCode) {
          const e = await takeEmbroidery(tx, o.embroideryCode, s.qty);
          patch.cutEmbBatchId = e.batchId;
          patch.cutEmbQty = e.taken;
          if (e.taken < s.qty) warnings.push(`Embroidered pieces (${o.embroideryCode}): ${e.taken ? `only ${e.taken} of ${s.qty} were` : "none are"} in stock`);
        } else patch.cutEmbQty = 0;
      } else if (!isCut(d.status) && taken) {
        // Back before Cut: give back exactly what was taken
        if (s.cutFabricId && s.cutMetres) await moveFabric(tx, user, s.cutFabricId, s.cutMetres, `${o.orderNo} · cut undone for ${s.staffName} (${s.tagNo})`);
        if (s.cutEmbBatchId && s.cutEmbQty)
          await tx
            .update(EP)
            .set({
              qtyUsed: sql`greatest(0, ${c(EP.qtyUsed)} - ${s.cutEmbQty})`,
            })
            .where(eq(EP.id, s.cutEmbBatchId));
        Object.assign(patch, {
          cutFabricId: null,
          cutMetres: null,
          cutEmbBatchId: null,
          cutEmbQty: null,
        });
      }
      patch.readyOn = d.status === "Ready" || d.status === "Collected" ? (s.readyOn ?? on) : null;
      if (d.status === "Collected") {
        patch.collectedOn = on;
        patch.collectedBy = d.collectedBy?.trim() || s.staffName;
      } else Object.assign(patch, { collectedOn: null, collectedBy: null });
      await tx.update(CS).set(patch).where(eq(CS.id, s.id));

      const rows = await tx.select({ status: CS.status }).from(CS).where(eq(CS.corporateOrderId, o.id));
      const next = rollUpStatus(o.status, rows);
      if (next !== o.status) await tx.update(CO).set({ status: next }).where(eq(CO.id, o.id));
      await audit(
        tx,
        user,
        "update",
        "corporate_staff",
        s.id,
        `${o.orderNo} ${s.staffName}: ${s.status} → ${d.status}${d.status === "Collected" ? ` (by ${patch.collectedBy})` : ""}`,
      );
      return { warnings, orderStatus: next };
    });
    refresh(orderId);
    revalidatePath("/fabrics");
    return ok(res);
  } catch (e) {
    if (e instanceof UserError || (e instanceof Error && e.message.startsWith("The order's fabric"))) return fail(e.message);
    throw e;
  }
}

export async function deleteCorporateStaff(staffId: number): Promise<Result<null>> {
  const user = await requireUser({ can: "delete" });
  const db = await getDb();
  const res = await db.transaction(async (tx: Tx) => {
    const [s] = await tx.select().from(CS).where(eq(CS.id, staffId)).for("update");
    if (!s) return { error: "Staff member not found" };
    if (s.cutMetres != null || s.cutEmbQty != null)
      return {
        error: "His garment is cut — move him back to Measured first, so the fabric and logo piece go back to stock",
      };
    await tx.delete(CS).where(eq(CS.id, s.id));
    await audit(tx, user, "delete", "corporate_staff", s.id, `${s.tagNo} ${s.staffName}`);
    return { orderId: s.corporateOrderId as number };
  });
  if ("error" in res) return fail(String(res.error));
  refresh(res.orderId);
  return ok(null);
}

/** Called right after the WhatsApp chat opens with the ready message. */
export async function markReadyMessageSent(staffIds: number[]): Promise<Result<null>> {
  await requireUser();
  if (!staffIds.length) return ok(null);
  const db = await getDb();
  const rows = await db
    .update(CS)
    .set({ readyMessageAt: new Date() })
    .where(
      sql`${c(CS.id)} in (${sql.join(
        staffIds.map((i) => sql`${i}`),
        sql`, `,
      )})`,
    )
    .returning({ o: CS.corporateOrderId });
  refresh(rows[0]?.o);
  return ok(null);
}

/* ───── Payments from the company ───── */

const PayInput = z.object({
  corporateOrderId: z.number().int().positive(),
  date: reqDate,
  amount: z.coerce.number<number>().positive("Amount must be more than 0"),
  mode: z.string().min(1),
  note: optText,
});

export async function addCorporatePayment(input: z.input<typeof PayInput>): Promise<Result<null>> {
  const user = await requireUser();
  const parsed = PayInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const d = parsed.data;
  const db = await getDb();
  await db.transaction(async (tx: Tx) => {
    const [o] = await tx.select().from(CO).where(eq(CO.id, d.corporateOrderId));
    if (!o) throw new Error("Order not found");
    const [p] = await tx
      .insert(CP)
      .values({ ...d, amount: round2(d.amount), createdBy: user.name })
      .returning({ id: CP.id });
    await postCash(tx, {
      source: "corporate_payment",
      sourceId: p.id,
      date: d.date,
      particulars: `${o.orderNo} payment · ${o.companyName}`,
      category: "Bulk Order Income",
      amountIn: round2(d.amount),
      mode: d.mode,
    });
    await audit(tx, user, "create", "payment", p.id, `${o.orderNo} ₹${d.amount}`);
  });
  refresh(d.corporateOrderId);
  return ok(null);
}

export async function deleteCorporatePayment(id: number): Promise<Result<null>> {
  const user = await requireUser({ can: "delete" });
  const db = await getDb();
  const [p] = await db.select().from(CP).where(eq(CP.id, id));
  if (!p) return fail("Payment not found");
  await db.transaction(async (tx: Tx) => {
    await tx.delete(CP).where(eq(CP.id, id));
    await removeCash(tx, "corporate_payment", id);
    await audit(tx, user, "delete", "payment", id, `corporate ₹${p.amount}`);
  });
  refresh(p.corporateOrderId);
  return ok(null);
}

/* ───── Embroidered pieces (bought in advance, kept in stock) ───── */

const EmbInput = z.object({
  date: reqDate,
  designCode: z.string().trim().min(1, "Enter the logo / design code"),
  qtyReceived: z.coerce.number<number>().int().positive("Enter the pieces received"),
  rate: z.coerce.number<number>().min(0).default(0),
  supplier: optText,
  remarks: optText,
});

export async function addEmbroideryBatch(input: z.input<typeof EmbInput>): Promise<Result<null>> {
  const user = await requireUser();
  if (!(await features()).corporate) return fail(NOT_YET);
  const parsed = EmbInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const db = await getDb();
  const [row] = await db
    .insert(EP)
    .values({ ...parsed.data, createdBy: user.name })
    .returning({ id: EP.id });
  await audit(db, user, "create", "embroidered_pieces", row.id, `${parsed.data.designCode} × ${parsed.data.qtyReceived}`);
  refresh();
  return ok(null);
}

export async function deleteEmbroideryBatch(id: number): Promise<Result<null>> {
  const user = await requireUser({ can: "delete" });
  const db = await getDb();
  const [b] = await db.select().from(EP).where(eq(EP.id, id));
  if (!b) return fail("Not found");
  if (b.qtyUsed > 0) return fail(`${b.qtyUsed} piece(s) of this batch are already used on cut garments — it cannot be deleted`);
  await db.delete(EP).where(eq(EP.id, id));
  await audit(db, user, "delete", "embroidered_pieces", id, `${b.designCode} × ${b.qtyReceived}`);
  refresh();
  return ok(null);
}

/**
 * Bill a staff member's own stitching order (garments + its fabric bill) to the company, or take it off again
 * (orderId null). The company bill then carries that order's amount for him instead of qty × rate, and the order no
 * longer shows a balance on him. Owner / partner only.
 */
export async function linkCorporateStaffOrder(staffId: number, orderId: number | null): Promise<Result<null>> {
  const user = await requireUser({ can: "delete" });
  if (!(await features()).coOrder) return fail("This needs the latest database update — it has not run yet");
  const db = await getDb();
  const res = await db.transaction(async (tx: Tx) => {
    const [s] = await tx.select().from(CS).where(eq(CS.id, staffId)).for("update");
    if (!s) return { error: "Staff member not found" };
    const [co] = await tx.select({ orderNo: CO.orderNo }).from(CO).where(eq(CO.id, s.corporateOrderId));
    let what = "taken off the company bill";
    if (orderId) {
      const [o] = await tx.select({ orderNo: schema.orders.orderNo, status: schema.orders.status }).from(schema.orders).where(eq(schema.orders.id, orderId));
      if (!o) return { error: "Stitching order not found" };
      if (o.status === "Cancelled") return { error: `${o.orderNo} is cancelled` };
      const [other] = await tx
        .select({ tagNo: CS.tagNo })
        .from(CS)
        .where(and(eq(CS.orderId, orderId), ne(CS.id, s.id)));
      if (other) return { error: `${o.orderNo} is already on the company bill (${other.tagNo})` };
      what = `${o.orderNo} billed to ${co?.orderNo ?? "the company"}`;
    }
    await tx.update(CS).set({ orderId }).where(eq(CS.id, s.id));
    await audit(tx, user, "update", "corporate_staff", s.id, `${s.tagNo} ${s.staffName}: ${what}`);
    return { coId: s.corporateOrderId as number, orderId: orderId ?? s.orderId };
  });
  if ("error" in res) return fail(String(res.error));
  refresh(res.coId);
  if (res.orderId) revalidatePath(`/orders/${res.orderId}`);
  revalidatePath("/orders");
  revalidatePath("/");
  return ok(null);
}

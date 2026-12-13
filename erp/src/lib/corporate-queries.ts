import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { features } from "@/lib/db/features";
import { round2 } from "@/lib/utils";
import { fabricBalance } from "@/lib/queries";
// Fully-qualified columns: inside a correlated subquery a bare "id" would name the subquery's own table
import { c } from "@/lib/db/sql";

const { corporateOrders: CO, corporateStaff: CS, embroideredPieces: EP, corporatePayments: CP } = schema;

/** Staff count, pieces, amount (pieces × rate) and money received — worked out, never stored. */
export async function corporateList() {
  if (!(await features()).corporate) return null;
  const db = await getDb();
  const rows = await db
    .select({
      id: CO.id,
      orderNo: CO.orderNo,
      date: CO.date,
      companyName: CO.companyName,
      clientBrand: CO.clientBrand,
      item: CO.item,
      rate: CO.rate,
      fabricCode: CO.fabricCode,
      deliveryDate: CO.deliveryDate,
      status: CO.status,
      staff: sql<number>`(select count(*) from ${CS} where ${c(CS.corporateOrderId)} = ${c(CO.id)})`.mapWith(Number),
      pieces: sql<number>`(select coalesce(sum(${c(CS.qty)}),0) from ${CS} where ${c(CS.corporateOrderId)} = ${c(CO.id)})`.mapWith(Number),
      ready: sql<number>`(select count(*) from ${CS} where ${c(CS.corporateOrderId)} = ${c(CO.id)} and ${c(CS.status)} in ('Ready','Collected'))`.mapWith(
        Number,
      ),
      pending: sql<number>`(select count(*) from ${CS} where ${c(CS.corporateOrderId)} = ${c(CO.id)} and ${c(CS.status)} = 'Ready')`.mapWith(Number),
      received: sql<number>`(select coalesce(sum(${c(CP.amount)}),0) from ${CP} where ${c(CP.corporateOrderId)} = ${c(CO.id)})`.mapWith(Number),
    })
    .from(CO)
    .orderBy(desc(CO.date), desc(CO.id));
  return rows.map((r) => {
    const total = round2(r.pieces * r.rate);
    return { ...r, amount: total, total, balance: round2(total - r.received) };
  });
}
export type CorporateListRow = NonNullable<Awaited<ReturnType<typeof corporateList>>>[number];

export async function corporateOrder(id: number) {
  if (!(await features()).corporate) return null;
  const db = await getDb();
  const [o] = await db.select().from(CO).where(eq(CO.id, id));
  if (!o) return undefined;
  const staff = await db
    .select({
      id: CS.id,
      slNo: CS.slNo,
      staffName: CS.staffName,
      phone: CS.phone,
      designation: CS.designation,
      item: CS.item,
      qty: CS.qty,
      tagNo: CS.tagNo,
      status: CS.status,
      readyOn: CS.readyOn,
      collectedOn: CS.collectedOn,
      collectedBy: CS.collectedBy,
      readyMessageAt: CS.readyMessageAt,
      remarks: CS.remarks,
      wearerId: CS.wearerId,
      cutMetres: CS.cutMetres,
      cutEmbQty: CS.cutEmbQty,
      /** whose customer record the wearer is under (an earlier company, if he moved) */
      wearerCustomerId: schema.wearers.customerId,
      /** latest measurement of this person (Measured On) */
      measuredOn: sql<string | null>`(select max(m.date)::text from measurements m where m.wearer_id = ${c(CS.wearerId)})`,
      measurements: sql<number>`(select count(*) from measurements m where m.wearer_id = ${c(CS.wearerId)})`.mapWith(Number),
    })
    .from(CS)
    .leftJoin(schema.wearers, eq(schema.wearers.id, CS.wearerId))
    .where(eq(CS.corporateOrderId, id))
    .orderBy(asc(CS.slNo));
  const payments = await db.select().from(CP).where(eq(CP.corporateOrderId, id)).orderBy(asc(CP.date), asc(CP.id));
  const pieces = staff.reduce((s, r) => s + r.qty, 0);
  const total = round2(pieces * o.rate);
  const received = round2(payments.reduce((s, p) => s + p.amount, 0));
  const totalMetres = round2(pieces * o.metresPerPiece);
  // Metres still to be cut (garments not cut yet) against what is in stock now
  const metresToCut = round2(staff.filter((r) => r.cutMetres == null).reduce((s, r) => s + r.qty, 0) * o.metresPerPiece);
  const fabricLeft = o.fabricId ? round2(await fabricBalance(o.fabricId)) : null;
  const emb = o.embroideryCode ? await embroideryLeft(o.embroideryCode) : null;
  const piecesToCut = staff.filter((r) => r.cutEmbQty == null).reduce((s, r) => s + r.qty, 0);
  return {
    order: o,
    staff,
    payments,
    pieces,
    total,
    received,
    balance: round2(total - received),
    totalMetres,
    metresToCut,
    fabricLeft,
    emb,
    piecesToCut,
  };
}
export type CorporateDetail = NonNullable<Awaited<ReturnType<typeof corporateOrder>>>;

export async function embroideryLeft(design: string) {
  const db = await getDb();
  const [r] = await db
    .select({
      left: sql<number>`coalesce(sum(${c(EP.qtyReceived)} - ${c(EP.qtyUsed)}),0)`.mapWith(Number),
    })
    .from(EP)
    .where(eq(sql`lower(${c(EP.designCode)})`, design.toLowerCase()));
  return r.left;
}

export async function embroideryBatches() {
  if (!(await features()).corporate) return null;
  const db = await getDb();
  const rows = await db.select().from(EP).orderBy(desc(EP.date), desc(EP.id));
  return rows.map((r) => ({ ...r, balance: r.qtyReceived - r.qtyUsed }));
}

/** Ready and not collected yet — across all corporate orders. */
export async function pendingCollection() {
  if (!(await features()).corporate) return null;
  const db = await getDb();
  return db
    .select({
      id: CS.id,
      orderId: CO.id,
      orderNo: CO.orderNo,
      companyName: CO.companyName,
      staffName: CS.staffName,
      phone: CS.phone,
      designation: CS.designation,
      item: CS.item,
      qty: CS.qty,
      tagNo: CS.tagNo,
      readyOn: CS.readyOn,
      readyMessageAt: CS.readyMessageAt,
    })
    .from(CS)
    .innerJoin(CO, eq(CO.id, CS.corporateOrderId))
    .where(eq(CS.status, "Ready"))
    .orderBy(asc(CS.readyOn), asc(CO.orderNo), asc(CS.slNo));
}

/** Fabric Stock rows to choose from on the order form. */
export async function fabricOptions() {
  const db = await getDb();
  const rows = await db
    .select({
      id: schema.fabrics.id,
      code: schema.fabrics.code,
      brand: schema.fabrics.brand,
      shade: schema.fabrics.shade,
      active: schema.fabrics.active,
    })
    .from(schema.fabrics)
    .orderBy(asc(schema.fabrics.code));
  const ids = rows.map((r) => r.id);
  const bal = new Map<number, number>();
  if (ids.length) {
    const sold = await db
      .select({
        id: schema.saleItems.fabricId,
        sold: sql<number>`coalesce(sum(${c(schema.saleItems.metres)}),0)`.mapWith(Number),
      })
      .from(schema.saleItems)
      .innerJoin(schema.sales, eq(schema.sales.id, schema.saleItems.saleId))
      .where(and(eq(schema.sales.cancelled, false), inArray(schema.saleItems.fabricId, ids)))
      .groupBy(schema.saleItems.fabricId);
    const bought = await db.select({ id: schema.fabrics.id, p: schema.fabrics.purchaseMtr }).from(schema.fabrics);
    const s = new Map(sold.map((x) => [x.id, x.sold]));
    for (const b of bought) bal.set(b.id, round2(b.p - (s.get(b.id) ?? 0)));
  }
  return rows.map((r) => ({ ...r, balance: bal.get(r.id) ?? 0 }));
}

/** Measurement records of these people (for the measurement dialog: edit the latest, or start from it). */
export async function staffMeasurements(wearerIds: number[]) {
  const ids = wearerIds.filter(Boolean);
  if (!ids.length) return [];
  const feat = await features();
  const { col, when } = await import("@/lib/db/ext");
  const db = await getDb();
  const rows = await db
    .select({
      m: schema.measurements,
      wearerId: col.measurementWearer,
      pocket: when(feat.pocket, col.measurementPocket),
      pantStyle: when(feat.pantStyle, col.measurementPantStyle),
    })
    .from(schema.measurements)
    .where(inArray(sql`"measurements"."wearer_id"`, ids))
    .orderBy(desc(schema.measurements.date), desc(schema.measurements.id));
  return rows.map((r) => ({
    ...r.m,
    wearerId: r.wearerId,
    pocket: r.pocket ?? null,
    pantStyle: r.pantStyle ?? null,
  }));
}

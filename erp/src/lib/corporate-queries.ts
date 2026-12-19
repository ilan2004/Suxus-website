import "server-only";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { features } from "@/lib/db/features";
import { round2 } from "@/lib/utils";
import { fabricBalance } from "@/lib/queries";
// Fully-qualified columns: inside a correlated subquery a bare "id" would name the subquery's own table
import { c } from "@/lib/db/sql";
import { companyBill } from "@/lib/corporate";

const { corporateOrders: CO, corporateStaff: CS, embroideredPieces: EP, corporatePayments: CP } = schema;

/** Staff count, pieces, amount (pieces × rate) and money received — worked out, never stored. */
export async function corporateList() {
  const feat = await features();
  if (!feat.corporate) return null;
  const db = await getDb();
  const rows = await db
    .select({
      id: CO.id,
      account: CO.account,
      orderNo: CO.orderNo,
      date: CO.date,
      companyName: CO.companyName,
      clientBrand: CO.clientBrand,
      item: CO.item,
      rate: CO.rate,
      logoRate: CO.logoRate,
      embroideryCode: CO.embroideryCode,
      discountType: CO.discountType,
      discountValue: CO.discountValue,
      fabricCode: CO.fabricCode,
      deliveryDate: CO.deliveryDate,
      status: CO.status,
      // written with explicit table names: inside a subquery the outer order's id must not resolve to the inner row's id
      staff: sql<number>`(select count(*) from corporate_staff cs where cs.corporate_order_id = "corporate_orders"."id")`.mapWith(Number),
      pieces: sql<number>`(select coalesce(sum(cs.qty),0) from corporate_staff cs where cs.corporate_order_id = "corporate_orders"."id")`.mapWith(Number),
      ready: sql<number>`(select count(*) from corporate_staff cs where cs.corporate_order_id = "corporate_orders"."id" and cs.status in ('Ready','Collected'))`.mapWith(Number),
      pending: sql<number>`(select count(*) from corporate_staff cs where cs.corporate_order_id = "corporate_orders"."id" and cs.status = 'Ready')`.mapWith(Number),
      received: sql<number>`(select coalesce(sum(cp.amount),0) from corporate_payments cp where cp.corporate_order_id = "corporate_orders"."id")`.mapWith(Number),
      // staff whose own stitching order the company pays: that order's amount still unpaid, instead of qty × rate
      ratePieces: feat.coOrder
        ? sql<number>`(select coalesce(sum(cs.qty),0) from corporate_staff cs where cs.corporate_order_id = "corporate_orders"."id" and cs.order_id is null)`.mapWith(
            Number,
          )
        : sql<number>`(select coalesce(sum(cs.qty),0) from corporate_staff cs where cs.corporate_order_id = "corporate_orders"."id")`.mapWith(Number),
      ordersDue: feat.coOrder
        ? sql<number>`(select coalesce(sum(o.total - coalesce((select sum(p.amount) from payments p where p.order_id = o.id),0)),0) from corporate_staff cs join orders o on o.id = cs.order_id where cs.corporate_order_id = "corporate_orders"."id")`.mapWith(
            Number,
          )
        : sql<number>`0`.mapWith(Number),
    })
    .from(CO)
    .orderBy(desc(CO.date), desc(CO.id));
  return rows.map((r) => {
    const bill = companyBill(r, { pieces: r.pieces, ratePieces: r.ratePieces, ordersDue: r.ordersDue });
    const { total } = bill;
    // rateTotal + logoTotal = what the company order itself earns; ordersDue = staff stitching orders it pays for
    return { ...r, amount: total, total, rateTotal: bill.rateTotal, logoTotal: bill.logoTotal, discount: bill.discount, balance: round2(total - r.received) };
  });
}
export type CorporateListRow = NonNullable<Awaited<ReturnType<typeof corporateList>>>[number];

export async function corporateOrder(id: number) {
  const feat = await features();
  if (!feat.corporate) return null;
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
      measuredOn: sql<string | null>`(select max(m.date)::text from measurements m where m.wearer_id = "corporate_staff"."wearer_id")`,
      measurements: sql<number>`(select count(*) from measurements m where m.wearer_id = "corporate_staff"."wearer_id")`.mapWith(Number),
      /** his own stitching order that the company pays for (null = billed at the order's rate) */
      orderId: feat.coOrder ? sql<number | null>`"corporate_staff"."order_id"` : sql<number | null>`null`,
    })
    .from(CS)
    .leftJoin(schema.wearers, eq(schema.wearers.id, CS.wearerId))
    .where(eq(CS.corporateOrderId, id))
    .orderBy(asc(CS.slNo));
  const payments = await db.select().from(CP).where(eq(CP.corporateOrderId, id)).orderBy(asc(CP.date), asc(CP.id));
  const linked = await staffOrders(staff, feat.coOrder);
  const staffWithOrder = staff.map((r) => ({
    ...r,
    order: r.orderId ? (linked.orders.get(r.orderId) ?? null) : null,
    candidates: linked.candidates.get(r.id) ?? [],
  }));
  const pieces = staff.reduce((s, r) => s + r.qty, 0);
  // Staff whose own stitching order the company pays are billed at that order (garments + fabric bill), the rest at the rate
  const ratePieces = staffWithOrder.filter((r) => !r.order).reduce((s, r) => s + r.qty, 0);
  const orderBills = staffWithOrder.filter((r) => r.order).map((r) => ({ staffName: r.staffName, ...r.order! }));
  const ordersTotal = round2(orderBills.reduce((s, b) => s + b.due, 0));
  const bill = companyBill(o, { pieces, ratePieces, ordersDue: ordersTotal });
  const { rateTotal, total } = bill;
  const received = round2(payments.reduce((s, p) => s + p.amount, 0));
  const totalMetres = round2(pieces * o.metresPerPiece);
  // Metres still to be cut (garments not cut yet) against what is in stock now
  const metresToCut = round2(staff.filter((r) => r.cutMetres == null).reduce((s, r) => s + r.qty, 0) * o.metresPerPiece);
  const fabricLeft = o.fabricId ? round2(await fabricBalance(o.fabricId)) : null;
  const emb = o.embroideryCode ? await embroideryLeft(o.embroideryCode) : null;
  const piecesToCut = staff.filter((r) => r.cutEmbQty == null).reduce((s, r) => s + r.qty, 0);
  return {
    order: o,
    staff: staffWithOrder,
    payments,
    pieces,
    ratePieces,
    rateTotal,
    orderBills,
    ordersTotal,
    /** embroidered logo pieces × logo charge, the bill before discount, the discount */
    logoPieces: bill.logoPieces,
    logoTotal: bill.logoTotal,
    gross: bill.gross,
    discount: bill.discount,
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

export type StaffOrder = { id: number; orderNo: string; date: string; items: string; total: number; paid: number; due: number; fabric: number; status: string };

/**
 * The stitching orders linked to staff rows, and for each unlinked staff member his open orders that could be
 * (orders of the customer his measurements are under, or with his phone; not cancelled, not on another company order).
 */
async function staffOrders(staff: { id: number; orderId: number | null; wearerCustomerId: number | null; phone: string | null }[], on: boolean) {
  const orders = new Map<number, StaffOrder>();
  const candidates = new Map<number, StaffOrder[]>();
  if (!on || !staff.length) return { orders, candidates };
  const db = await getDb();
  const O = schema.orders;
  const custIds = [...new Set(staff.map((r) => r.wearerCustomerId).filter((x): x is number => !!x))];
  const phones = [...new Set(staff.map((r) => r.phone?.replace(/\D/g, "").slice(-10)).filter((x): x is string => !!x && x.length === 10))];
  const linkedIds = staff.map((r) => r.orderId).filter((x): x is number => !!x);
  const conds = [
    linkedIds.length ? inArray(O.id, linkedIds) : null,
    custIds.length ? and(inArray(O.customerId, custIds), sql`${c(O.status)} <> 'Cancelled'`) : null,
    phones.length ? and(sql`right(regexp_replace(coalesce(${c(O.phone)}, ''), '\\D', '', 'g'), 10) in ${phones}`, sql`${c(O.status)} <> 'Cancelled'`) : null,
  ].filter(Boolean);
  if (!conds.length) return { orders, candidates };
  const rows = await db
    .select({
      id: O.id,
      orderNo: O.orderNo,
      date: O.date,
      customerId: O.customerId,
      phone: O.phone,
      status: O.status,
      total: O.total,
      fabric: O.fabricAmount,
      items: sql<string>`coalesce((select string_agg(oi.qty || ' × ' || oi.item, ', ') from order_items oi where oi.order_id = "orders"."id"), '')`,
      paid: sql<number>`coalesce((select sum(p.amount) from payments p where p.order_id = "orders"."id"), 0)`.mapWith(Number),
      taken: sql<boolean>`exists (select 1 from corporate_staff cs where cs.order_id = "orders"."id")`,
    })
    .from(O)
    .where(sql.join(conds as never[], sql` or `))
    .orderBy(desc(O.id));
  const as = (r: (typeof rows)[number]): StaffOrder => ({
    id: r.id,
    orderNo: r.orderNo,
    date: r.date,
    items: r.items,
    total: r.total,
    paid: r.paid,
    due: round2(r.total - r.paid),
    fabric: r.fabric,
    status: r.status,
  });
  for (const r of rows) orders.set(r.id, as(r));
  for (const s of staff) {
    if (s.orderId) continue;
    const ph = s.phone?.replace(/\D/g, "").slice(-10);
    const mine = rows.filter(
      (r) =>
        !r.taken &&
        r.status !== "Cancelled" &&
        ((s.wearerCustomerId && r.customerId === s.wearerCustomerId) || (ph && ph.length === 10 && (r.phone ?? "").replace(/\D/g, "").endsWith(ph))),
    );
    if (mine.length) candidates.set(s.id, mine.map(as));
  }
  return { orders, candidates };
}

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
    // cloth only — items counted in pieces are not cut into uniforms
    .where(sql`${c(schema.fabrics.unit)} <> 'piece'`)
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

import "server-only";
import { SUXUS } from "./business-account";
import { c } from "@/lib/db/sql";
import { and, asc, desc, eq, getTableColumns, inArray, ne, sql } from "drizzle-orm";
import { getDb, schema } from "./db";
import { col, when } from "./db/ext";
import { features } from "./db/features";
import type { QualityTexts } from "./item-description";

const { staff, customers, fabrics, saleItems, sales, orders, orderItems, payments } = schema;

export async function staffOptions(activeOnly = true) {
  const db = await getDb();
  return db
    .select({ id: staff.id, name: staff.name, role: staff.role, pieceRate: staff.pieceRate })
    .from(staff)
    .where(activeOnly ? eq(staff.status, "Active") : undefined)
    .orderBy(asc(staff.code));
}

export async function customerOptions() {
  const db = await getDb();
  return db
    .select({
      id: customers.id,
      code: customers.code,
      name: customers.name,
      phone: customers.phone,
      place: customers.place,
      // Other people measured under this customer (children etc.) — so searching "Anas" finds his parent's account
      people: when((await features()).wearers, sql<string | null>`(select string_agg(${c(schema.wearers.name)}, ', ' order by ${c(schema.wearers.id)}) from ${schema.wearers} where ${c(schema.wearers.customerId)} = ${c(customers.id)} and not ${c(schema.wearers.isSelf)})`),
    })
    .from(customers)
    .orderBy(asc(customers.name));
}

/** Metres sold per fabric (excluding cancelled bills). */
function soldSubquery() {
  return sql<number>`coalesce((
    select sum(${c(saleItems.metres)}) from ${saleItems}
    join ${sales} on ${c(sales.id)} = ${c(saleItems.saleId)}
    where ${c(saleItems.fabricId)} = ${c(fabrics.id)} and ${c(sales.cancelled)} = false
  ), 0)`.mapWith(Number);
}

export async function fabricsWithStock() {
  const db = await getDb();
  const { stock } = await features();
  const sold = soldSubquery();
  const rows = await db
    .select({
      id: fabrics.id,
      code: fabrics.code,
      barcode: fabrics.barcode,
      /** "metre" or "piece" — Bought / Sold / Balance are in this unit */
      unit: fabrics.unit,
      brand: fabrics.brand,
      type: fabrics.type,
      shade: fabrics.shade,
      composition: fabrics.composition,
      colourFamily: fabrics.colourFamily,
      supplierId: fabrics.supplierId,
      purchaseDate: fabrics.purchaseDate,
      createdAt: fabrics.createdAt,
      /** last time stock came in: entered, or the latest Add stock (Fabric Stock lists the newest first) */
      lastIn: (stock
        ? sql<string>`greatest(${fabrics.createdAt}, (select max(m.created_at) from fabric_stock_moves m where m.fabric_id = ${fabrics.id} and m.kind = 'receipt'))`
        : sql<string>`${fabrics.createdAt}`
      ).mapWith(String),
      purchaseMtr: fabrics.purchaseMtr,
      costPerMtr: fabrics.costPerMtr,
      // First-entry snapshot (Add stock) — null until the database has it
      ...(stock ? { openingMtr: col.fabricOpeningMtr, openingCostPerMtr: col.fabricOpeningCost } : { openingMtr: sql<number | null>`null`, openingCostPerMtr: sql<number | null>`null` }),
      saleRate: fabrics.saleRate,
      mrp: fabrics.mrp,
      mrpSource: fabrics.mrpSource,
      familyPrice: fabrics.familyPrice,
      collection: fabrics.collection,
      pieceMtr: fabrics.pieceMtr,
      remarks: fabrics.remarks,
      /** its own text for customers; null = the text of its quality (qualityTexts) */
      itemDescription: fabrics.itemDescription,
      active: fabrics.active,
      broughtInBy: fabrics.broughtInBy,
      photoUrls: fabrics.photoUrls,
      thumbUrls: fabrics.thumbUrls,
      photoOriginalUrls: fabrics.photoOriginalUrls,
      pattern: fabrics.pattern,
      patternMm: fabrics.patternMm,
      patternMmSource: fabrics.patternMmSource,
      dominantHex: fabrics.dominantHex,
      secondaryHexes: fabrics.secondaryHexes,
      colourSources: fabrics.colourSources,
      thumbnailUrl: fabrics.thumbnailUrl,
      soldMtr: sold,
    })
    .from(fabrics)
    .orderBy(asc(fabrics.code));
  return rows.map((r) => {
    const balance = Math.round((r.purchaseMtr - r.soldMtr) * 100) / 100;
    return { ...r, balanceMtr: balance, stockValue: Math.round(balance * r.costPerMtr), totalCost: Math.round(r.purchaseMtr * r.costPerMtr) };
  });
}

/** Stock balance of each fabric (in its own unit: metres, or pieces for unit "piece"), e.g. for "one label per piece". */
export async function fabricBalances(ids: number[]): Promise<Map<number, number>> {
  if (!ids.length) return new Map();
  const db = await getDb();
  const rows = await db
    .select({ id: fabrics.id, purchaseMtr: fabrics.purchaseMtr, soldMtr: soldSubquery() })
    .from(fabrics)
    .where(inArray(fabrics.id, ids));
  return new Map(rows.map((r) => [r.id, Math.round((r.purchaseMtr - r.soldMtr) * 100) / 100]));
}

/** The Item description of every Brand / Quality that has one. */
export async function qualityTexts(): Promise<QualityTexts> {
  const rows = await (await getDb()).select().from(schema.fabricDescriptions);
  return Object.fromEntries(rows.map((r) => [r.key, r.description]));
}

/** For people without the "costs" permission: cost price, stock value and capital source never leave the server. */
export function withoutFabricCosts<T extends { costPerMtr: number; openingCostPerMtr?: number | null; stockValue: number; totalCost: number; broughtInBy?: string | null }>(rows: T[]): T[] {
  return rows.map((r) => ({ ...r, costPerMtr: 0, openingCostPerMtr: null, stockValue: 0, totalCost: 0, broughtInBy: null }));
}
export type FabricRow = Awaited<ReturnType<typeof fabricsWithStock>>[number];

export async function fabricBalance(fabricId: number, excludeSaleId?: number) {
  const db = await getDb();
  const [f] = await db.select({ purchaseMtr: fabrics.purchaseMtr }).from(fabrics).where(eq(fabrics.id, fabricId));
  if (!f) return 0;
  const [s] = await db
    .select({ sold: sql<number>`coalesce(sum(${c(saleItems.metres)}),0)`.mapWith(Number) })
    .from(saleItems)
    .innerJoin(sales, eq(sales.id, saleItems.saleId))
    .where(and(eq(saleItems.fabricId, fabricId), eq(sales.cancelled, false), excludeSaleId ? ne(sales.id, excludeSaleId) : undefined));
  return f.purchaseMtr - s.sold;
}

/** The company order that pays for a stitching order (a corporate staff member's own order), or null. */
export function companyOrderSql(on: boolean) {
  return on
    ? sql<{ id: number; orderNo: string; company: string } | null>`(select json_build_object('id', co.id, 'orderNo', co.order_no, 'company', co.company_name) from corporate_staff cs join corporate_orders co on co.id = cs.corporate_order_id where cs.order_id = "orders"."id" order by cs.id limit 1)`
    : sql<null>`null`;
}
export type CompanyOrderRef = { id: number; orderNo: string; company: string } | null;
const asCompany = (v: unknown): CompanyOrderRef => (typeof v === "string" ? JSON.parse(v) : ((v as CompanyOrderRef) ?? null));

/** Orders with paid & balance. */
export async function ordersWithBalance(where?: ReturnType<typeof eq>) {
  const db = await getDb();
  const paid = sql<number>`coalesce((select sum(${c(payments.amount)}) from ${payments} where ${c(payments.orderId)} = ${c(orders.id)}),0)`.mapWith(Number);
  const itemsSummary = sql<string>`coalesce((select string_agg(${c(orderItems.qty)} || ' × ' || ${c(orderItems.item)}, ', ') from ${orderItems} where ${c(orderItems.orderId)} = ${c(orders.id)}),'')`;
  // Tailor is per item: each line with who has it (null = not given out yet)
  // wearer: whose garment, only when it is not the customer themself (Self → null)
  // Whose garment (Wearers) — a plain null until the database has it
  const feat = await features();
  const wearerName = feat.wearers
    ? sql`(select case when "wearers"."is_self" then null else "wearers"."name" end from "wearers" where "wearers"."id" = "order_items"."wearer_id")`
    : sql`null`;
  const variantCol = feat.variant ? sql`"order_items"."variant"` : sql`null`;
  const itemTailors = sql<{ item: string; qty: number; tailorId: number | null; tailor: string | null; wearer: string | null; variant: string | null }[]>`coalesce((select json_agg(json_build_object('item', ${c(orderItems.item)}, 'qty', ${c(orderItems.qty)}, 'tailorId', ${c(orderItems.tailorId)}, 'tailor', (select ${c(staff.name)} from ${staff} where ${c(staff.id)} = ${c(orderItems.tailorId)}), 'wearer', ${wearerName}, 'variant', ${variantCol}) order by ${c(orderItems.id)}) from ${orderItems} where ${c(orderItems.orderId)} = ${c(orders.id)}), '[]'::json)`;
  const pieces = sql<number>`coalesce((select sum(${c(orderItems.qty)}) from ${orderItems} where ${c(orderItems.orderId)} = ${c(orders.id)}),0)`.mapWith(Number);
  const itemNames = sql<string>`coalesce((select string_agg(distinct ${c(orderItems.item)}, ', ') from ${orderItems} where ${c(orderItems.orderId)} = ${c(orders.id)}),'')`;
  const altPhone = sql<string | null>`(select ${c(schema.customers.altPhone)} from ${schema.customers} where ${c(schema.customers.id)} = ${c(orders.customerId)})`;
  const rows = await db
    .select({
      id: orders.id,
      orderNo: orders.orderNo,
      account: orders.account,
      date: orders.date,
      customerId: orders.customerId,
      customerName: orders.customerName,
      phone: orders.phone,
      altPhone,
      workType: orders.workType,
      urgency: orders.urgency,
      trialDate: orders.trialDate,
      deliveryDate: orders.deliveryDate,
      status: orders.status,
      itemTailors,
      total: orders.total,
      paid,
      items: itemsSummary,
      itemNames,
      pieces,
      deliveredOn: orders.deliveredOn,
      companyOrder: companyOrderSql(feat.coOrder),
    })
    .from(orders)
    .where(where)
    .orderBy(desc(orders.id));
  return rows.map((r) => {
    const lines = (typeof r.itemTailors === "string" ? JSON.parse(r.itemTailors) : r.itemTailors) as { item: string; qty: number; tailorId: number | null; tailor: string | null; wearer: string | null; variant: string | null }[];
    // billed to a company: the company pays the rest — not a balance on the customer
    const companyOrder = asCompany(r.companyOrder);
    const owed = Math.round((r.total - r.paid) * 100) / 100;
    return { ...r, companyOrder, companyDue: companyOrder ? owed : 0, itemTailors: lines, tailorName: tailorSummary(lines), balance: companyOrder ? 0 : owed };
  });
}

/** "Shamshu (Shirt), Mujeeb (Pant)" — who has which items; null when no item is given out yet. */
export function tailorSummary(lines: { item: string; tailor: string | null }[]) {
  const by = new Map<string, string[]>();
  for (const l of lines) by.set(l.tailor ?? "Not assigned", [...new Set([...(by.get(l.tailor ?? "Not assigned") ?? []), l.item])]);
  if (![...by.keys()].some((k) => k !== "Not assigned")) return null;
  return [...by.entries()].map(([t, its]) => `${t} (${its.join(", ")})`).join(", ");
}
export type OrderRow = Awaited<ReturnType<typeof ordersWithBalance>>[number];

export async function orderPaid(orderId: number) {
  const db = await getDb();
  const [r] = await db
    .select({ s: sql<number>`coalesce(sum(${c(payments.amount)}),0)`.mapWith(Number) })
    .from(payments)
    .where(eq(payments.orderId, orderId));
  return r.s;
}

export async function salesList() {
  const db = await getDb();
  // pieces (gift boxes …) are shown and counted apart from metres
  const isPc = sql`exists (select 1 from fabrics fu where fu.id = si.fabric_id and fu.unit = 'piece')`;
  const items = sql<string>`coalesce((select string_agg(si.description || ' ' || case when ${isPc} then round(si.metres)::int || ' pcs' else si.metres::float8 || 'm' end, ', ') from sale_items si where si.sale_id = ${c(sales.id)}),'')`;
  const metres = sql<number>`coalesce((select sum(si.metres) from sale_items si where si.sale_id = ${c(sales.id)} and si.description not like 'Delivery — %' and not ${isPc}),0)`.mapWith(Number);
  const pieces = sql<number>`coalesce((select sum(si.metres) from sale_items si where si.sale_id = ${c(sales.id)} and ${isPc}),0)`.mapWith(Number);
  const soldBy = sql<string | null>`(select ${c(staff.name)} from ${staff} where ${c(staff.id)} = ${c(sales.soldById)})`;
  const orderNo = sql<string | null>`(select ${c(orders.orderNo)} from ${orders} where ${c(orders.id)} = ${c(sales.orderId)})`;
  return db
    .select({
      id: sales.id,
      billNo: sales.billNo,
      date: sales.date,
      customerName: sales.customerName,
      phone: sales.phone,
      net: sales.net,
      discount: sales.discount,
      paymentMode: sales.paymentMode,
      stitchingHere: sales.stitchingHere,
      cancelled: sales.cancelled,
      items,
      metres,
      pieces,
      soldBy,
      orderNo,
    })
    .from(sales)
    .orderBy(desc(sales.id));
}
export type SaleRow = Awaited<ReturnType<typeof salesList>>[number];

export async function getSaleFull(id: number) {
  const db = await getDb();
  const [sale] = await db.select().from(sales).where(eq(sales.id, id));
  if (!sale) return null;
  const rows = await db
    .select({ item: saleItems, photos: fabrics.photoUrls, unit: fabrics.unit })
    .from(saleItems)
    .leftJoin(fabrics, eq(fabrics.id, saleItems.fabricId))
    .where(eq(saleItems.saleId, id))
    .orderBy(asc(saleItems.id));
  // unit: "metre" or "piece" (lines without a stock item are metres)
  const items = rows.map((r) => ({ ...r.item, photos: r.photos ?? [], unit: r.unit ?? "metre" }));
  const [seller] = sale.soldById ? await db.select({ name: staff.name }).from(staff).where(eq(staff.id, sale.soldById)) : [];
  const [order] = sale.orderId
    ? await db
        .select({ id: orders.id, orderNo: orders.orderNo, deliveryDate: orders.deliveryDate, urgency: orders.urgency, total: orders.total })
        .from(orders)
        .where(eq(orders.id, sale.orderId))
    : [];
  return { ...sale, items, soldByName: seller?.name ?? null, order: order ?? null };
}

export async function getOrderFull(id: number) {
  const db = await getDb();
  const [order] = await db.select().from(orders).where(eq(orders.id, id));
  if (!order) return null;
  const { wearers: hasWearers, variant: hasVariant, prices: hasPrices } = await features();
  const items = await db
    .select({
      ...getTableColumns(orderItems),
      wearerId: when(hasWearers, col.orderItemWearer),
      variant: when(hasVariant, col.orderItemVariant),
      // stitching price list snapshot: the list price when the charge was filled, and who changed it if different
      listRate: when(hasPrices, col.orderItemListRate),
      rateChangedBy: when(hasPrices, col.orderItemRateChangedBy),
    })
    .from(orderItems)
    .where(eq(orderItems.orderId, id))
    .orderBy(asc(orderItems.id));
  const pays = await db.select().from(payments).where(eq(payments.orderId, id)).orderBy(asc(payments.id));
  const itemTailorIds = [...new Set(items.map((i) => i.tailorId).filter((x): x is number => !!x))];
  const itemPeople = itemTailorIds.length ? await db.select({ id: staff.id, name: staff.name }).from(staff).where(inArray(staff.id, itemTailorIds)) : [];
  const wearerIds = [...new Set(items.map((i) => i.wearerId).filter((x): x is number => !!x))];
  const itemWearers = wearerIds.length && hasWearers
    ? await db
        .select({ id: schema.wearers.id, name: schema.wearers.name, relation: schema.wearers.relation, school: schema.wearers.school, isSelf: schema.wearers.isSelf })
        .from(schema.wearers)
        .where(inArray(schema.wearers.id, wearerIds))
    : [];
  // Which fabric each garment is cut from (fabric requirement) — none before that database update
  const fabricOf = new Map<number, number>();
  if (items.length && (await features()).itemFabric)
    for (const r of await db
      .select({ itemId: schema.orderItemFabrics.orderItemId, fabricId: schema.orderItemFabrics.fabricId })
      .from(schema.orderItemFabrics)
      .where(inArray(schema.orderItemFabrics.orderItemId, items.map((i) => i.id))))
      fabricOf.set(r.itemId, r.fabricId);
  // The measurement record chosen for a garment (none = the newest)
  const measureOf = new Map<number, number>();
  if (items.length && (await features()).itemMeasure)
    for (const r of await db.select().from(schema.orderItemMeasurements).where(inArray(schema.orderItemMeasurements.orderItemId, items.map((i) => i.id)))) measureOf.set(r.orderItemId, r.measurementId);
  const itemsWithTailor = items.map((i) => {
    const w = itemWearers.find((x) => x.id === i.wearerId) ?? null;
    // wearerName: whose garment, as printed for the tailor (Self = the customer's own name)
    return { ...i, fabricId: fabricOf.get(i.id) ?? null, measurementId: measureOf.get(i.id) ?? null, tailor: itemPeople.find((p) => p.id === i.tailorId)?.name ?? null, wearer: w, wearerName: w ? (w.isSelf ? (order.customerName ?? "Self") : w.name) : null };
  });
  const ids = [order.tailorId, order.broughtById].filter(Boolean) as number[];
  const people = ids.length ? await db.select({ id: staff.id, name: staff.name }).from(staff).where(inArray(staff.id, ids)) : [];
  const sale = order.saleId ? await getSaleFull(order.saleId) : null;
  const paid = pays.reduce((s, p) => s + p.amount, 0);
  const [co] = (await features()).coOrder ? await db.select({ v: companyOrderSql(true) }).from(orders).where(eq(orders.id, order.id)) : [];
  const companyOrder = asCompany(co?.v);
  const owed = Math.round((order.total - paid) * 100) / 100;
  return {
    ...order,
    /** billed to a company (corporate order): what is left is the company's, not the customer's */
    companyOrder,
    companyDue: companyOrder ? owed : 0,
    items: itemsWithTailor,
    /** More than one person's garments in this order (or someone other than Self) — show whose each item is. */
    showWearers: itemWearers.some((w) => !w.isSelf),
    payments: pays,
    sale,
    tailorName: tailorSummary(itemsWithTailor),
    broughtByName: people.find((p) => p.id === order.broughtById)?.name ?? null,
    paid,
    balance: companyOrder ? 0 : owed,
  };
}
export type OrderFull = NonNullable<Awaited<ReturnType<typeof getOrderFull>>>;

/* ───────────── Phase 3 ───────────── */

export async function bulkList() {
  const db = await getDb();
  const { bulkOrders, bulkOrderItems } = schema;
  const paid = sql<number>`coalesce((select sum(${c(payments.amount)}) from ${payments} where ${c(payments.bulkOrderId)} = ${c(bulkOrders.id)}),0)`.mapWith(Number);
  const pieces = sql<number>`coalesce((select sum(${c(bulkOrderItems.qty)}) from ${bulkOrderItems} where ${c(bulkOrderItems.bulkOrderId)} = ${c(bulkOrders.id)}),0)`.mapWith(Number);
  const items = sql<string>`coalesce((select string_agg(distinct ${c(bulkOrderItems.item)}, ', ') from ${bulkOrderItems} where ${c(bulkOrderItems.bulkOrderId)} = ${c(bulkOrders.id)}),'')`;
  const brought = sql<string | null>`(select ${c(staff.name)} from ${staff} where ${c(staff.id)} = ${c(bulkOrders.broughtById)})`;
  const rows = await db
    .select({
      id: bulkOrders.id,
      orderNo: bulkOrders.orderNo,
      account: bulkOrders.account,
      date: bulkOrders.date,
      institution: bulkOrders.institution,
      contactPerson: bulkOrders.contactPerson,
      phone: bulkOrders.phone,
      deliveryDate: bulkOrders.deliveryDate,
      status: bulkOrders.status,
      total: bulkOrders.total,
      paid,
      pieces,
      items,
      broughtBy: brought,
    })
    .from(bulkOrders)
    .orderBy(desc(bulkOrders.id));
  return rows.map((r) => ({ ...r, balance: Math.round((r.total - r.paid) * 100) / 100 }));
}
export type BulkRow = Awaited<ReturnType<typeof bulkList>>[number];

export async function getBulkFull(id: number) {
  const db = await getDb();
  const [o] = await db.select().from(schema.bulkOrders).where(eq(schema.bulkOrders.id, id));
  if (!o) return null;
  const hasPrices = (await features()).prices;
  const items = await db
    .select({
      ...getTableColumns(schema.bulkOrderItems),
      variant: when(hasPrices, col.bulkItemVariant),
      listRate: when(hasPrices, col.bulkItemListRate),
      rateChangedBy: when(hasPrices, col.bulkItemRateChangedBy),
    })
    .from(schema.bulkOrderItems)
    .where(eq(schema.bulkOrderItems.bulkOrderId, id))
    .orderBy(asc(schema.bulkOrderItems.id));
  const pays = await db.select().from(payments).where(eq(payments.bulkOrderId, id)).orderBy(asc(payments.id));
  const [b] = o.broughtById ? await db.select({ name: staff.name }).from(staff).where(eq(staff.id, o.broughtById)) : [];
  const paid = pays.reduce((s, p) => s + p.amount, 0);
  return { ...o, items, payments: pays, broughtByName: b?.name ?? null, paid, balance: Math.round((o.total - paid) * 100) / 100 };
}
export type BulkFull = NonNullable<Awaited<ReturnType<typeof getBulkFull>>>;

export async function suppliersWithBalance() {
  const db = await getDb();
  const { suppliers, purchases, supplierPayments, setupExpenses } = schema;
  const billed = sql<number>`coalesce((select sum(${c(purchases.total)}) from ${purchases} where ${c(purchases.supplierId)} = ${c(suppliers.id)}),0)`.mapWith(Number);
  const paidAtBill = sql<number>`coalesce((select sum(${c(purchases.paid)}) from ${purchases} where ${c(purchases.supplierId)} = ${c(suppliers.id)}),0)`.mapWith(Number);
  const paidLater = sql<number>`coalesce((select sum(${c(supplierPayments.amount)}) from ${supplierPayments} where ${c(supplierPayments.supplierId)} = ${c(suppliers.id)}),0)`.mapWith(Number);
  // Setup expenses belong to a supplier when linked, or when "Paid To" contains the supplier's name
  const setupMatch = sql`(${c(setupExpenses.supplierId)} = ${c(suppliers.id)} or (${c(setupExpenses.supplierId)} is null and ${c(setupExpenses.paidTo)} ilike '%' || trim(split_part(${c(suppliers.name)}, '(', 1)) || '%'))`;
  const setupPaid = sql<number>`coalesce((select sum(${c(setupExpenses.amount)}) from ${setupExpenses} where ${setupMatch} and coalesce(${c(setupExpenses.mode)}, '') <> 'Credit (Due)'),0)`.mapWith(Number);
  const setupCredit = sql<number>`coalesce((select sum(${c(setupExpenses.amount)}) from ${setupExpenses} where ${setupMatch} and ${c(setupExpenses.mode)} = 'Credit (Due)'),0)`.mapWith(Number);
  const lastPaid = sql<string | null>`greatest(
    (select max(${c(supplierPayments.date)}) from ${supplierPayments} where ${c(supplierPayments.supplierId)} = ${c(suppliers.id)}),
    (select max(${c(purchases.date)}) from ${purchases} where ${c(purchases.supplierId)} = ${c(suppliers.id)} and ${c(purchases.paid)} > 0)
  )`;
  const lastMode = sql<string | null>`(select ${c(supplierPayments.mode)} from ${supplierPayments} where ${c(supplierPayments.supplierId)} = ${c(suppliers.id)} order by ${c(supplierPayments.date)} desc, ${c(supplierPayments.id)} desc limit 1)`;
  const rows = await db
    .select({
      id: suppliers.id,
      name: suppliers.name,
      type: suppliers.type,
      place: suppliers.place,
      phone: suppliers.phone,
      upi: suppliers.upi,
      bank: suppliers.bank,
      gstNo: suppliers.gstNo,
      supplies: suppliers.supplies,
      aliases: suppliers.aliases,
      openingBalance: suppliers.openingBalance,
      notes: suppliers.notes,
      billed,
      paidAtBill,
      paidLater,
      setupPaid,
      setupCredit,
      lastPaid,
      lastMode,
    })
    .from(suppliers)
    .orderBy(asc(suppliers.name));
  // Owed = opening balance + fabric purchases + setup goods taken on credit ("Credit (Due)" only)
  // Balance = owed − (paid at purchase + payments on account)
  return rows.map((r) => {
    const opening = Number(r.openingBalance) || 0;
    const owed = opening + r.billed + r.setupCredit;
    return {
      ...r,
      openingBalance: opening,
      owed: Math.round(owed * 100) / 100,
      paid: Math.round((r.paidAtBill + r.paidLater) * 100) / 100,
      balance: Math.round((owed - r.paidAtBill - r.paidLater) * 100) / 100,
    };
  });
}
export type SupplierRow = Awaited<ReturnType<typeof suppliersWithBalance>>[number];

/** Suppliers we still owe money to, largest first, plus the total (the "Balance to pay" figure). */
export async function supplierDues() {
  const rows = await suppliersWithBalance();
  const due = rows
    .filter((r) => r.balance > 0)
    .sort((a, b) => b.balance - a.balance || a.name.localeCompare(b.name))
    .map((r) => ({ id: r.id, name: r.name, supplies: r.supplies, balance: r.balance, lastPaid: r.lastPaid, lastMode: r.lastMode, phone: r.phone, upi: r.upi, bank: r.bank }));
  const total = Math.round(due.reduce((s, r) => s + r.balance, 0) * 100) / 100;
  return { rows: due, total, all: rows };
}
export type SupplierDue = Awaited<ReturnType<typeof supplierDues>>["rows"][number];

export async function purchasesList() {
  const db = await getDb();
  const { purchases, suppliers } = schema;
  return db
    .select({
      id: purchases.id,
      date: purchases.date,
      supplierId: purchases.supplierId,
      supplierName: suppliers.name,
      invoiceNo: purchases.invoiceNo,
      description: purchases.description,
      qty: purchases.qty,
      rate: purchases.rate,
      taxable: purchases.taxable,
      gstPct: purchases.gstPct,
      gstAmount: purchases.gstAmount,
      total: purchases.total,
      paid: purchases.paid,
      remarks: purchases.remarks,
      /** scanned bill photos / PDF (private) */
      billFiles: purchases.billFiles,
      /** "scan" = saved with Scan bill (edited on its own screen) */
      source: purchases.source,
    })
    .from(purchases)
    .leftJoin(suppliers, eq(suppliers.id, purchases.supplierId))
    .orderBy(desc(purchases.date), desc(purchases.id));
}
export type PurchaseRow = Awaited<ReturnType<typeof purchasesList>>[number];

export async function cashBookRows() {
  const db = await getDb();
  return db.select().from(schema.cashBook).where(eq(schema.cashBook.account, SUXUS)).orderBy(asc(schema.cashBook.date), asc(schema.cashBook.id));
}
export type CashRow = Awaited<ReturnType<typeof cashBookRows>>[number];

/**
 * Supplier payments made later (Suppliers → Pay supplier) applied to that supplier's bills, OLDEST FIRST — for
 * showing each purchase as Paid / Part paid / Due. A worked-out view only: the supplier balance is the same as before.
 * Order per supplier: opening balance, then credit setup expenses and purchases by date (purchases by entry order on
 * the same date). What a bill paid on its own day counts for that bill first.
 */
export async function purchasePaymentStatus(): Promise<Map<number, { paidLater: number; paid: number; due: number; status: "paid" | "part" | "due" }>> {
  const db = await getDb();
  const { suppliers, purchases, supplierPayments, setupExpenses } = schema;
  const [sups, pays, bills, setups] = await Promise.all([
    db.select({ id: suppliers.id, name: suppliers.name, opening: suppliers.openingBalance }).from(suppliers),
    db.select({ supplierId: supplierPayments.supplierId, amount: supplierPayments.amount }).from(supplierPayments),
    db.select({ id: purchases.id, supplierId: purchases.supplierId, date: purchases.date, total: purchases.total, paid: purchases.paid }).from(purchases),
    db
      .select({ id: setupExpenses.id, supplierId: setupExpenses.supplierId, paidTo: setupExpenses.paidTo, date: setupExpenses.date, amount: setupExpenses.amount })
      .from(setupExpenses)
      .where(eq(setupExpenses.mode, "Credit (Due)")),
  ]);
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const out = new Map<number, { paidLater: number; paid: number; due: number; status: "paid" | "part" | "due" }>();
  for (const s of sups) {
    let pool = r2(pays.filter((p) => p.supplierId === s.id).reduce((a, p) => a + Number(p.amount), 0));
    const key = s.name.split("(")[0].trim().toLowerCase();
    // same rule as the supplier balance: linked, or "Paid To" contains the supplier's name
    const mySetups = setups.filter((x) => x.supplierId === s.id || (x.supplierId == null && key && (x.paidTo ?? "").toLowerCase().includes(key)));
    const myBills = bills.filter((b) => b.supplierId === s.id);
    if (!myBills.length) continue;
    const items: { date: string; order: number; amount: number; billId?: number }[] = [
      { date: "0000-00-00", order: 0, amount: Number(s.opening) || 0 },
      ...mySetups.map((x) => ({ date: x.date, order: 1, amount: Number(x.amount) })),
      ...myBills.map((b) => ({ date: b.date, order: 2 + b.id / 1e9, amount: r2(b.total - b.paid), billId: b.id })),
    ].sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order);
    for (const it of items) {
      const take = Math.max(0, Math.min(pool, it.amount));
      pool = r2(pool - take);
      if (it.billId == null) continue;
      const b = myBills.find((x) => x.id === it.billId)!;
      const due = r2(Math.max(0, it.amount - take));
      const paid = r2(b.paid + take);
      out.set(b.id, { paidLater: r2(take), paid, due, status: due <= 0.5 ? "paid" : paid > 0 ? "part" : "due" });
    }
  }
  return out;
}

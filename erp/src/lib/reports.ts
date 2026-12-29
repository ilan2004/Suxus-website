import "server-only";
import { SHORT_CREDIT } from "./bill-check";
import { SUXUS } from "./business-account";
import { countsAsSale } from "./sale-rules";
import { openingClothValue } from "./db/ext";
import { features } from "./db/features";
import { and, eq, gte, isNull, lte, ne, notInArray, sql, type AnyColumn, type SQL } from "drizzle-orm";
import { getDb, schema } from "./db";
import { c } from "./db/sql";
import { getSettings } from "./settings";
import { fabricsWithStock } from "./queries";

const { sales, saleItems, orders, payments, bulkOrders, purchases, supplierPayments, tailorWages, wagePayments, incentivePayouts, cashBook, setupExpenses, openingStock, staff, fabrics } = schema;
const num = (s: SQL) => sql<number>`coalesce(${s}, 0)`.mapWith(Number);
const r2 = (n: number) => Math.round(n * 100) / 100;

/* ───────────── Incentive (same rules as the "Incentive" sheet) ───────────── */

export function slabRate(collected: number, slabs: { from: number; to: number; rate: number }[]) {
  // Excel: MATCH(collected, From column, 1) → the last slab whose "From" ≤ collected
  const sorted = [...slabs].sort((a, b) => a.from - b.from);
  let rate = 0;
  for (const s of sorted) if (collected >= s.from) rate = s.rate;
  return rate;
}

export async function incentiveFor(from: string, to: string) {
  const db = await getDb();
  const settings = await getSettings();
  const people = await db.select().from(staff).where(eq(staff.status, "Active")).orderBy(staff.code);
  const inRange = (col: AnyColumn) => and(gte(col, from), lte(col, to));

  const out = [];
  for (const p of people) {
    const [st] = await db
      .select({ v: num(sql`sum(${orders.total})`) })
      .from(orders)
      .where(and(eq(orders.broughtById, p.id), inRange(orders.date), ne(orders.status, "Cancelled"), eq(orders.account, SUXUS)));
    const [bk] = await db
      .select({ v: num(sql`sum(${bulkOrders.total})`) })
      .from(bulkOrders)
      .where(and(eq(bulkOrders.broughtById, p.id), inRange(bulkOrders.date), ne(bulkOrders.status, "Cancelled"), eq(bulkOrders.account, SUXUS)));
    const [fs] = await db
      .select({ v: num(sql`sum(${sales.net})`) })
      .from(sales)
      .where(and(eq(sales.soldById, p.id), inRange(sales.date), eq(sales.cancelled, false), eq(sales.stitchingHere, false), eq(sales.account, SUXUS)));
    // Collection (money actually received in the period) — the base for incentive
    const [colOrders] = await db
      .select({ v: num(sql`sum(${payments.amount})`) })
      .from(payments)
      .where(and(gte(payments.date, from), lte(payments.date, to), eq(payments.account, SUXUS), sql`${c(payments.orderId)} in (select ${c(orders.id)} from ${orders} where ${c(orders.broughtById)} = ${p.id})`));
    const [colBulk] = await db
      .select({ v: num(sql`sum(${payments.amount})`) })
      .from(payments)
      .where(and(gte(payments.date, from), lte(payments.date, to), eq(payments.account, SUXUS), sql`${c(payments.bulkOrderId)} in (select ${c(bulkOrders.id)} from ${bulkOrders} where ${c(bulkOrders.broughtById)} = ${p.id})`));
    const [colFabric] = await db
      .select({ v: num(sql`sum(${sales.net})`) })
      .from(sales)
      .where(and(eq(sales.soldById, p.id), inRange(sales.date), eq(sales.cancelled, false), eq(sales.stitchingHere, false), ne(sales.paymentMode, "Credit (Due)"), eq(sales.account, SUXUS)));
    const [rec] = await db
      .select()
      .from(incentivePayouts)
      .where(and(eq(incentivePayouts.staffId, p.id), eq(incentivePayouts.fromDate, from), eq(incentivePayouts.toDate, to)));

    const business = r2(st.v + bk.v + fs.v);
    const collected = r2(colOrders.v + colBulk.v + colFabric.v);
    const own = p.ownIncentivePct ?? 0;
    const rate = own > 0 ? own : slabRate(collected, settings.slabs);
    out.push({
      staffId: p.id,
      name: p.name,
      role: p.role,
      eligible: p.incentive || own > 0,
      ownRate: own > 0,
      stitching: st.v,
      bulk: bk.v,
      fabric: fs.v,
      business,
      collected,
      rate,
      incentive: r2(collected * rate),
      record: rec ?? null,
    });
  }
  return out;
}
export type IncentiveRow = Awaited<ReturnType<typeof incentiveFor>>[number];

/* ───────────── Capital account (same as the "Capital Account" sheet) ───────────── */

/** upTo: only money put in / taken out up to that day (Opening date preview); omitted = all time. */
export async function capitalAccount(upTo?: string) {
  const db = await getDb();
  const { partner: partners } = (await getSettings()).lists;
  const names = partners.filter((p) => p !== "Business Account");
  const rows = [];
  for (const name of names) {
    const [setup] = await db.select({ v: num(sql`sum(${setupExpenses.amount})`) }).from(setupExpenses).where(and(eq(setupExpenses.paidBy, name), upTo ? lte(setupExpenses.date, upTo) : undefined));
    const [assets] = await db
      .select({ v: num(sql`sum(${openingStock.qty} * ${openingStock.unitValue})`) })
      .from(openingStock)
      .where(eq(openingStock.ownedBy, name));
    // fabric rolls marked "brought in by" this partner in Fabric Stock (value at cost when brought in)
    const [cloth] = await db
      .select({ v: num(openingClothValue((await features()).stock)) })
      .from(fabrics)
      .where(eq(fabrics.broughtInBy, name));
    const stock = { v: r2(assets.v + cloth.v) };
    const [capital] = await db
      .select({ v: num(sql`sum(${cashBook.amountIn})`) })
      .from(cashBook)
      .where(and(eq(cashBook.category, "Capital Introduced"), eq(cashBook.partner, name), eq(cashBook.account, SUXUS), upTo ? lte(cashBook.date, upTo) : undefined));
    const [drawn] = await db
      .select({ v: num(sql`sum(${cashBook.amountOut})`) })
      .from(cashBook)
      .where(and(eq(cashBook.category, "Owner Withdrawal"), eq(cashBook.partner, name), eq(cashBook.account, SUXUS), upTo ? lte(cashBook.date, upTo) : undefined));
    // suppliers paid from this partner's own money (Suppliers → Pay supplier, "Paid by" = the partner)
    const [suppliersPaid] = await db
      .select({ v: num(sql`sum(${schema.supplierPayments.amount})`) })
      .from(schema.supplierPayments)
      .where(and(eq(schema.supplierPayments.paidBy, name), upTo ? lte(schema.supplierPayments.date, upTo) : undefined));
    // family-price bills paid from this partner's capital (goods taken, or the money kept by the partner)
    const [goods] = await db
      .select({ v: num(sql`sum(${sales.net})`) })
      .from(sales)
      .where(and(eq(sales.partner, name), eq(sales.cancelled, false), eq(sales.account, SUXUS), upTo ? lte(sales.date, upTo) : undefined));
    rows.push({ name, setup: setup.v, stock: stock.v, capital: capital.v, suppliers: suppliersPaid.v, total: r2(setup.v + stock.v + capital.v + suppliersPaid.v), withdrawn: drawn.v, goods: goods.v });
  }
  const grand = rows.reduce((s, r) => s + r.total, 0);
  return rows.map((r) => ({ ...r, share: grand > 0 ? r.total / grand : 0, net: r2(r.total - r.withdrawn - r.goods) }));
}
export type CapitalRow = Awaited<ReturnType<typeof capitalAccount>>[number];

/* ───────────── Summary (same as the "Summary" sheet, plus a few extras) ───────────── */

export async function summary(from: string, to: string) {
  const db = await getDb();
  const between = (col: AnyColumn) => and(gte(col, from), lte(col, to));
  const one = async (q: Promise<{ v: number }[]>) => (await q)[0]?.v ?? 0;

  const fabricSales = await one(
    db.select({ v: num(sql`sum(${sales.net})`) }).from(sales).where(and(between(sales.date), eq(sales.cancelled, false), countsAsSale(), eq(sales.account, SUXUS))),
  );
  const metres = await one(
    db
      .select({ v: num(sql`sum(${saleItems.metres})`) })
      .from(saleItems)
      .innerJoin(sales, eq(sales.id, saleItems.saleId))
      // metres only — pieces are never added to metres
      .where(and(between(sales.date), eq(sales.cancelled, false), eq(sales.account, SUXUS), sql`${c(saleItems.description)} not like 'Delivery — %' and not exists (select 1 from fabrics fu where fu.id = ${c(saleItems.fabricId)} and fu.unit = 'piece')`)),
  );
  const byWork = async (w: string) =>
    one(db.select({ v: num(sql`sum(${orders.total})`) }).from(orders).where(and(between(orders.date), eq(orders.workType, w), ne(orders.status, "Cancelled"), eq(orders.account, SUXUS))));
  const shopStitch = await byWork("Shop Fabric Stitching");
  const outsideStitch = await byWork("Outside Fabric Stitching");
  const alteration = await byWork("Alteration");
  const bulk = await one(db.select({ v: num(sql`sum(${bulkOrders.total})`) }).from(bulkOrders).where(and(between(bulkOrders.date), ne(bulkOrders.status, "Cancelled"), eq(bulkOrders.account, SUXUS))));
  const income = r2(fabricSales + shopStitch + outsideStitch + alteration + bulk);

  // less what was billed but not received (Scan bill → Short): the supplier owes it back
  const purchaseTotal = r2(
    (await one(db.select({ v: num(sql`sum(${purchases.total})`) }).from(purchases).where(between(purchases.date)))) -
      (await one(db.select({ v: num(sql`sum(${supplierPayments.amount})`) }).from(supplierPayments).where(and(between(supplierPayments.date), eq(supplierPayments.mode, SHORT_CREDIT))))),
  );
  const wages = await one(db.select({ v: num(sql`sum(${tailorWages.amount})`) }).from(tailorWages).where(and(between(tailorWages.date), eq(tailorWages.account, SUXUS))));
  const incentive = await one(db.select({ v: num(sql`sum(${incentivePayouts.incentive})`) }).from(incentivePayouts).where(between(incentivePayouts.fromDate)));
  // Manual cash-book expenses only (automatic entries are already counted above); capital movements excluded
  const otherExpenses = await one(
    db
      .select({ v: num(sql`sum(${cashBook.amountOut})`) })
      .from(cashBook)
      .where(and(between(cashBook.date), isNull(cashBook.source), eq(cashBook.account, SUXUS), notInArray(cashBook.category, ["Owner Withdrawal", "Capital Introduced"]))),
  );
  const expenseByCat = await db
    .select({ category: cashBook.category, v: num(sql`sum(${cashBook.amountOut})`) })
    .from(cashBook)
    .where(and(between(cashBook.date), isNull(cashBook.source), eq(cashBook.account, SUXUS), notInArray(cashBook.category, ["Owner Withdrawal", "Capital Introduced"])))
    .groupBy(cashBook.category);
  const expenses = r2(purchaseTotal + wages + incentive + otherExpenses);

  const cashIn = await one(db.select({ v: num(sql`sum(${cashBook.amountIn})`) }).from(cashBook).where(and(between(cashBook.date), eq(cashBook.account, SUXUS))));
  const cashOut = await one(db.select({ v: num(sql`sum(${cashBook.amountOut})`) }).from(cashBook).where(and(between(cashBook.date), eq(cashBook.account, SUXUS))));

  // Setup (all time, like the Excel)
  const setupTotal = await one(db.select({ v: num(sql`sum(${setupExpenses.amount})`) }).from(setupExpenses));
  const setupBy = await db
    .select({ paidBy: setupExpenses.paidBy, v: num(sql`sum(${setupExpenses.amount})`) })
    .from(setupExpenses)
    .groupBy(setupExpenses.paidBy);

  // Pending (as of now)
  const custStitch = await one(
    db
      .select({ v: num(sql`sum(${orders.total} - coalesce((select sum(${c(payments.amount)}) from ${payments} where ${c(payments.orderId)} = ${c(orders.id)}),0))`) })
      .from(orders)
      // orders billed to a company are on the company order, not the customer
      .where(and(ne(orders.status, "Cancelled"), eq(orders.account, SUXUS), (await features()).coOrder ? sql`not exists (select 1 from corporate_staff cs where cs.order_id = ${c(orders.id)})` : undefined)),
  );
  const custBulk = await one(
    db
      .select({ v: num(sql`sum(${bulkOrders.total} - coalesce((select sum(${c(payments.amount)}) from ${payments} where ${c(payments.bulkOrderId)} = ${c(bulkOrders.id)}),0))`) })
      .from(bulkOrders)
      .where(and(ne(bulkOrders.status, "Cancelled"), eq(bulkOrders.account, SUXUS))),
  );
  const supplierBal = r2(
    (await one(db.select({ v: num(sql`sum(${purchases.total} - ${purchases.paid})`) }).from(purchases))) -
      (await one(db.select({ v: num(sql`sum(${supplierPayments.amount})`) }).from(supplierPayments))),
  );
  const wageBal = r2(
    (await one(db.select({ v: num(sql`sum(${tailorWages.amount} - ${tailorWages.paid})`) }).from(tailorWages).where(eq(tailorWages.account, SUXUS)))) -
      (await one(db.select({ v: num(sql`sum(${wagePayments.amount})`) }).from(wagePayments).where(eq(wagePayments.account, SUXUS)))),
  );
  const incentiveBal = await one(db.select({ v: num(sql`sum(${incentivePayouts.incentive} - ${incentivePayouts.paid})`) }).from(incentivePayouts));

  const fabrics = (await fabricsWithStock()).filter((f) => f.active);
  const openingValue = r2(
    (await one(db.select({ v: num(sql`sum(${openingStock.qty} * ${openingStock.unitValue})`) }).from(openingStock))) +
      (await one(db.select({ v: num(openingClothValue((await features()).stock)) }).from(schema.fabrics).where(sql`${schema.fabrics.broughtInBy} is not null`))),
  );
  const capital = await capitalAccount();

  return {
    from,
    to,
    income: { fabricSales, metres, shopStitch, outsideStitch, alteration, bulk, total: income },
    expenses: { purchases: purchaseTotal, wages, incentive, other: otherExpenses, byCategory: expenseByCat.filter((e) => e.v > 0), total: expenses },
    surplus: r2(income - expenses),
    cash: { in: cashIn, out: cashOut, net: r2(cashIn - cashOut) },
    setup: { total: setupTotal, byPartner: setupBy },
    pending: { stitching: custStitch, bulk: custBulk, suppliers: supplierBal, wages: wageBal, incentive: incentiveBal },
    stock: {
      metres: r2(fabrics.filter((f) => f.unit !== "piece").reduce((s, f) => s + f.balanceMtr, 0)),
      pieces: fabrics.filter((f) => f.unit === "piece").reduce((s, f) => s + f.balanceMtr, 0),
      value: r2(fabrics.reduce((s, f) => s + f.stockValue, 0)),
      opening: openingValue,
    },
    capital,
  };
}
export type Summary = Awaited<ReturnType<typeof summary>>;

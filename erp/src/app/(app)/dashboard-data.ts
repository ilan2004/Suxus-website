import "server-only";
import { SUXUS } from "@/lib/business-account";
import { countsAsSale } from "@/lib/sale-rules";
import { cache } from "react";
import { and, eq, gte, isNull, sql } from "drizzle-orm";
import { c } from "@/lib/db/sql";
import { getDb, schema } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { bulkList, fabricsWithStock, ordersWithBalance, supplierDues } from "@/lib/queries";
import { addDays, today } from "@/lib/utils";

/*
 * Dashboard data, one loader per kind. cache() makes each run at most once per request even when
 * several cards use it (orders feed the strip, the figures and Deliveries).
 */

export const loadOrders = cache(() => ordersWithBalance());
export const loadBulk = cache(() => bulkList());
export const loadFabrics = cache(() => fabricsWithStock());
export const loadShop = cache(() => getSetting("shop"));
export const loadLists = cache(() => getSetting("lists"));
export const loadDues = cache(() => supplierDues());

export const loadToday = cache(async () => {
  const db = await getDb();
  const t = today();
  const { sales, payments, saleItems } = schema;
  const [salesToday, paysToday] = await Promise.all([
    db
      .select({
        count: sql<number>`count(*)`.mapWith(Number),
        net: sql<number>`coalesce(sum(${c(sales.net)}),0)`.mapWith(Number),
        // metres only — pieces (gift boxes …) are counted apart
        metres: sql<number>`coalesce(sum((select sum(si.metres) from sale_items si where si.sale_id = ${c(sales.id)} and si.description not like 'Delivery — %' and not exists (select 1 from fabrics fu where fu.id = si.fabric_id and fu.unit = 'piece'))),0)`.mapWith(Number),
        pieces: sql<number>`coalesce(sum((select sum(si.metres) from sale_items si where si.sale_id = ${c(sales.id)} and exists (select 1 from fabrics fu where fu.id = si.fabric_id and fu.unit = 'piece'))),0)`.mapWith(Number),
      })
      .from(sales)
      .where(and(eq(sales.date, t), eq(sales.cancelled, false), eq(sales.account, SUXUS))),
    db
      .select({ amount: sql<number>`coalesce(sum(${c(payments.amount)}),0)`.mapWith(Number) })
      .from(payments)
      .where(and(eq(payments.date, t), eq(payments.account, SUXUS))),
  ]);
  return { bills: salesToday[0]?.count ?? 0, salesNet: salesToday[0]?.net ?? 0, metres: salesToday[0]?.metres ?? 0, pieces: salesToday[0]?.pieces ?? 0, paysToday: paysToday[0]?.amount ?? 0 };
});

export const loadIncome = cache(async (t: string) => {
  const db = await getDb();
  const opening = (await getSetting("opening")).date ?? null;
  const from30 = opening && opening > addDays(t, -29) ? opening : addDays(t, -29);
  const { sales, payments } = schema;
  const [salesByDay, paysByDay] = await Promise.all([
    db
      .select({ date: sales.date, amount: sql<number>`coalesce(sum(${c(sales.net)}),0)`.mapWith(Number) })
      .from(sales)
      .where(and(gte(sales.date, from30), eq(sales.cancelled, false), countsAsSale(), eq(sales.account, SUXUS)))
      .groupBy(sales.date),
    db
      .select({ date: payments.date, amount: sql<number>`coalesce(sum(${c(payments.amount)}),0)`.mapWith(Number) })
      .from(payments)
      .where(and(gte(payments.date, from30), eq(payments.account, SUXUS)))
      .groupBy(payments.date),
  ]);
  // Dates as plain "YYYY-MM-DD" text whatever the driver returns
  const iso = (d: unknown) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
  return { opening, sales: salesByDay.map((r) => ({ date: iso(r.date), amount: r.amount })), pays: paysByDay.map((r) => ({ date: iso(r.date), amount: r.amount })) };
});

export const loadPendingSales = cache(async () => {
  const db = await getDb();
  const { sales } = schema;
  return db
    .select({ id: sales.id, billNo: sales.billNo, customerName: sales.customerName })
    .from(sales)
    .where(and(eq(sales.stitchingHere, true), isNull(sales.orderId), eq(sales.cancelled, false)));
});

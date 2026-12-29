"use server";

import { revalidatePath } from "next/cache";
import { and, inArray, isNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { moveOrderBills } from "@/lib/sale-rules";
import { getSetting, saveSetting } from "@/lib/settings";
import { openingPreview, type OpeningPreview } from "@/lib/opening";
import { accountLabel, accountPartner, isBusinessAccount } from "@/lib/business-account";
import { fail, ok, type Result } from "./util";

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** What setting this opening date would do — nothing is saved. */
export async function previewOpening(date: string): Promise<Result<OpeningPreview>> {
  await requireUser({ can: "money" });
  if (!DAY.test(date)) return fail("Choose a date");
  return ok(await openingPreview(date));
}

/** Save (or clear, with null) the opening date. Nothing else changes: it only moves where the reports start. */
export async function saveOpeningDate(date: string | null): Promise<Result<null>> {
  const user = await requireUser({ can: "money" });
  if (date !== null && !DAY.test(date)) return fail("Choose a date");
  const db = await getDb();
  await saveSetting("opening", { date, setAt: new Date().toISOString(), setBy: user.name });
  await audit(db, user, "update", "settings", "opening", date ? `Opening date set to ${date}` : "Opening date cleared");
  revalidatePath("/", "layout");
  return ok(null);
}

/* ───────────── Account of entries (SUXUS / Krishnankutty / Sample) ───────────── */

export type AssignKind = "sales" | "orders" | "bulk" | "corporate" | "wages" | "wagePayments" | "cash";
const TABLE = {
  sales: schema.sales,
  orders: schema.orders,
  bulk: schema.bulkOrders,
  corporate: schema.corporateOrders,
  wages: schema.tailorWages,
  wagePayments: schema.wagePayments,
  cash: schema.cashBook,
} as const;
const KINDS = Object.keys(TABLE) as AssignKind[];

export type AssignRow = { id: number; date: string; no: string | null; name: string | null; amount: number; account: string; note: string | null; /** Shop fabric inside an order */ fabric: number };

/** Entries of one kind for the "Change account" list (a date range and/or one account). */
export async function listForAssign(kind: AssignKind, f: { from?: string; to?: string; account?: string }): Promise<Result<AssignRow[]>> {
  await requireUser({ can: "money" });
  if (!KINDS.includes(kind)) return fail("Unknown kind");
  const from = f.from && DAY.test(f.from) ? f.from : "1900-01-01";
  const to = f.to && DAY.test(f.to) ? f.to : "2999-12-31";
  const acc = f.account && isBusinessAccount(f.account) ? f.account : null;
  const accSql = acc ? sql`and t.account = ${acc}` : sql``;
  const q = {
    sales: sql`select t.id, t.date::text as date, t.bill_no as no, t.customer_name as name, t.net as amount, t.account,
      case when t.cancelled then 'Cancelled' when t.payment_mode = 'Credit (Due)' then 'On credit' else null end as note
      from sales t where t.date between ${from} and ${to} ${accSql}`,
    orders: sql`select t.id, t.date::text as date, t.order_no as no, t.customer_name as name, t.total as amount, t.account,
      t.status || ' · paid ' || coalesce((select sum(p.amount) from payments p where p.order_id = t.id), 0)::text
        || case when t.fabric_amount > 0 then ' · fabric ' || t.fabric_amount::float8::text || coalesce((select ' (from ' || s.partner || '''s capital)' from sales s where s.id = t.sale_id and s.partner is not null), '') || ' · stitching ' || t.stitching_amount::float8::text else '' end as note,
      t.fabric_amount as fabric
      from orders t where t.date between ${from} and ${to} ${accSql}`,
    bulk: sql`select t.id, t.date::text as date, t.order_no as no, t.institution as name, t.total as amount, t.account,
      t.status || ' · paid ' || coalesce((select sum(p.amount) from payments p where p.bulk_order_id = t.id), 0)::text as note
      from bulk_orders t where t.date between ${from} and ${to} ${accSql}`,
    corporate: sql`select t.id, t.date::text as date, t.order_no as no, t.company_name as name,
      coalesce((select sum(cp.amount) from corporate_payments cp where cp.corporate_order_id = t.id), 0) as amount, t.account,
      'received (pieces billed on the order)' as note
      from corporate_orders t where t.date between ${from} and ${to} ${accSql}`,
    wages: sql`select t.id, t.date::text as date, t.order_no as no, (select s.name from staff s where s.id = t.tailor_id) || ' · ' || t.item as name,
      t.amount, t.account, null as note
      from tailor_wages t where t.date between ${from} and ${to} ${accSql}`,
    wagePayments: sql`select t.id, t.date::text as date, null as no, (select s.name from staff s where s.id = t.tailor_id) as name,
      t.amount, t.account, t.note
      from wage_payments t where t.date between ${from} and ${to} ${accSql}`,
    // Only hand-made cash entries: automatic ones follow their sale / payment / wage
    cash: sql`select t.id, t.date::text as date, t.category as no, t.particulars as name,
      case when t.amount_in > 0 then t.amount_in else -t.amount_out end as amount, t.account, t.mode as note
      from cash_book t where t.source is null and t.date between ${from} and ${to} ${accSql}`,
  }[kind];
  const db = await getDb();
  const res = await db.execute(sql`${q} order by 2, 1 limit 2000`);
  const rows = (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as Record<string, unknown>[];
  return ok(
    rows.map((r) => ({
      id: Number(r.id),
      date: String(r.date),
      no: (r.no as string | null) ?? null,
      name: (r.name as string | null) ?? null,
      amount: Math.round(Number(r.amount ?? 0) * 100) / 100,
      account: String(r.account),
      note: (r.note as string | null) ?? null,
      fabric: Number(r.fabric ?? 0),
    })),
  );
}

/**
 * Move one or many entries to an account. Their payments and cash-book rows follow (database triggers).
 * fabricFrom (orders to Krishnankutty): the partner whose capital pays for the shop fabric in them — see moveOrderBills.
 */
export async function changeAccount(kind: AssignKind, ids: number[], account: string, fabricFrom?: string | null): Promise<Result<{ changed: number }>> {
  const user = await requireUser({ can: "money" });
  if (!KINDS.includes(kind)) return fail("Unknown kind");
  if (!isBusinessAccount(account)) return fail("Choose an account");
  const list = [...new Set(ids.filter((i) => Number.isInteger(i) && i > 0))];
  if (!list.length) return fail("Select at least one entry");
  if (list.length > 2000) return fail("Too many at once — 2000 at most");
  if (fabricFrom) {
    const { partner } = await getSetting("lists");
    if (kind !== "orders" || !accountPartner(account)) return fail("Only stitching orders moved to a partner take the fabric from capital");
    if (!partner.includes(fabricFrom) || fabricFrom === "Business Account") return fail("Choose a partner from the list");
  }
  const db = await getDb();
  const t = TABLE[kind];
  const changed = await db.transaction(async (tx) => {
    const where = kind === "cash" ? and(inArray(t.id, list), isNull(schema.cashBook.source)) : inArray(t.id, list);
    const done = await tx.update(t).set({ account }).where(where).returning({ id: t.id });
    if (kind === "orders" && done.length) await moveOrderBills(tx, done.map((x) => x.id), account, fabricFrom ?? null);
    await audit(tx, user, "update", kind, null, `${done.length} ${kind} moved to ${accountLabel(account)}${fabricFrom ? ` (fabric from ${fabricFrom}'s capital)` : ""}: ${done.map((d) => d.id).slice(0, 50).join(", ")}${done.length > 50 ? " …" : ""}`);
    return done.length;
  });
  revalidatePath("/", "layout");
  return ok({ changed });
}

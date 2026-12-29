import "server-only";
import { sql, type SQL } from "drizzle-orm";
import { getDb } from "./db";
import { getSetting } from "./settings";
import { capitalAccount, summary } from "./reports";
import { stockValuer } from "./accounting/ledger";
import { addDays, resolvePeriod, today } from "./utils";
import { BUSINESS_ACCOUNTS } from "./business-account";

/*
 * Opening date: the day SUXUS opened. Summary, Dashboard and Reports start from it by default; older entries are
 * seen with the "Before opening" filter. Nothing is deleted or changed by setting it — it only moves where the
 * reports start, so the date can be changed or cleared at any time.
 */

export const BEFORE_FROM = "2020-01-01";

export async function openingDate(): Promise<string | null> {
  const d = (await getSetting("opening")).date;
  return d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null;
}

/** The report period: what the URL asks for, else opening date → today once the date is set, else this month. */
export async function periodWithOpening(sp: { from?: string; to?: string }) {
  const opening = await openingDate();
  const ok = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
  if (!ok(sp.from) && !ok(sp.to) && opening) {
    const t = today();
    return { from: opening, to: t > opening ? t : opening, opening };
  }
  return { ...resolvePeriod(sp), opening };
}

async function rows<T>(q: SQL): Promise<T[]> {
  const db = await getDb();
  const res = await db.execute(q);
  return (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as T[];
}
const n = (v: unknown) => Math.round((Number(v) || 0) * 100) / 100;

/* ───────────── Money of the other accounts (Krishnankutty, Sample) ───────────── */

export async function otherAccounts() {
  const out = [];
  for (const a of BUSINESS_ACCOUNTS.filter((x) => x.key !== "suxus")) {
    const k = a.key;
    const [r] = await rows<Record<string, unknown>>(sql`select
      (select count(*) from sales where account = ${k} and not cancelled) as sales_n,
      (select coalesce(sum(net),0) from sales where account = ${k} and not cancelled) as sales,
      (select coalesce(sum(net),0) from sales where account = ${k} and not cancelled and payment_mode = 'Credit (Due)') as sales_credit,
      (select count(*) from orders where account = ${k} and status <> 'Cancelled') as orders_n,
      (select coalesce(sum(total),0) from orders where account = ${k} and status <> 'Cancelled') as orders,
      (select coalesce(sum(s.net),0) from sales s join orders o on o.id = s.order_id where o.account = ${k} and o.status <> 'Cancelled' and s.account = 'suxus' and s.partner is not null and not s.cancelled) as fabric_capital,
      (select count(*) from bulk_orders where account = ${k} and status <> 'Cancelled') as bulk_n,
      (select coalesce(sum(total),0) from bulk_orders where account = ${k} and status <> 'Cancelled') as bulk,
      (select count(*) from corporate_orders where account = ${k}) as corp_n,
      (select coalesce(sum(amount),0) from payments where account = ${k}) as received,
      (select coalesce(sum(amount),0) from corporate_payments where account = ${k}) as corp_received,
      (select coalesce(sum(amount),0) from tailor_wages where account = ${k}) as wages,
      (select coalesce(sum(paid),0) from tailor_wages where account = ${k}) + (select coalesce(sum(amount),0) from wage_payments where account = ${k}) as wages_paid,
      (select coalesce(sum(amount_in),0) from cash_book where account = ${k}) as cash_in,
      (select coalesce(sum(amount_out),0) from cash_book where account = ${k}) as cash_out,
      (select count(*) from cash_book where account = ${k} and source is null) as manual_cash_n`);
    // Still to receive: order + bulk balances (what is left after payments) and fabric bills on credit
    const due = await rows<{ kind: string; id: number; no: string; date: string; name: string | null; total: unknown; paid: unknown }>(sql`
      select 'order' as kind, o.id, o.order_no as no, o.date::text as date, o.customer_name as name, o.total,
        coalesce((select sum(p.amount) from payments p where p.order_id = o.id), 0) as paid
      from orders o where o.account = ${k} and o.status <> 'Cancelled'
      union all
      select 'bulk', b.id, b.order_no, b.date::text, b.institution, b.total,
        coalesce((select sum(p.amount) from payments p where p.bulk_order_id = b.id), 0)
      from bulk_orders b where b.account = ${k} and b.status <> 'Cancelled'
      union all
      select 'sale', s.id, s.bill_no, s.date::text, s.customer_name, s.net, 0
      from sales s where s.account = ${k} and not s.cancelled and not s.stitching_here and s.payment_mode = 'Credit (Due)'
      order by 4`);
    const toReceive = due.map((d) => ({ ...d, total: n(d.total), paid: n(d.paid), balance: n(n(d.total) - n(d.paid)) })).filter((d) => d.balance > 0);
    out.push({
      key: k,
      label: a.label,
      ml: a.ml,
      sales: { count: Number(r.sales_n), total: n(r.sales) },
      orders: { count: Number(r.orders_n), total: n(r.orders), fabricFromCapital: n(r.fabric_capital) },
      bulk: { count: Number(r.bulk_n), total: n(r.bulk) },
      corporate: Number(r.corp_n),
      received: n(n(r.received) + n(r.corp_received)),
      wages: { earned: n(r.wages), paid: n(r.wages_paid) },
      cash: { in: n(r.cash_in), out: n(r.cash_out), manual: Number(r.manual_cash_n) },
      toReceive,
      toReceiveTotal: n(toReceive.reduce((s, d) => s + d.balance, 0)),
    });
  }
  return out;
}
export type OtherAccount = Awaited<ReturnType<typeof otherAccounts>>[number];

/* ───────────── Preview of an opening date ───────────── */

export async function openingPreview(date: string) {
  const dayBefore = addDays(date, -1);
  // SUXUS entries dated before the opening date: they leave the default Summary / Dashboard / Reports
  const [b] = await rows<Record<string, unknown>>(sql`select
    (select count(*) from sales where account = 'suxus' and not cancelled and date < ${date}) as sales_n,
    (select coalesce(sum(net),0) from sales where account = 'suxus' and not cancelled and (not stitching_here or partner is not null) and date < ${date}) as sales,
    (select count(*) from orders where account = 'suxus' and status <> 'Cancelled' and date < ${date}) as orders_n,
    (select coalesce(sum(total),0) from orders where account = 'suxus' and status <> 'Cancelled' and date < ${date}) as orders,
    (select count(*) from bulk_orders where account = 'suxus' and status <> 'Cancelled' and date < ${date}) as bulk_n,
    (select coalesce(sum(total),0) from bulk_orders where account = 'suxus' and status <> 'Cancelled' and date < ${date}) as bulk,
    (select count(*) from purchases where date < ${date}) as purchases_n,
    (select coalesce(sum(total),0) from purchases where date < ${date}) as purchases,
    (select count(*) from tailor_wages where account = 'suxus' and date < ${date}) as wages_n,
    (select coalesce(sum(amount),0) from tailor_wages where account = 'suxus' and date < ${date}) as wages,
    (select count(*) from cash_book where account = 'suxus' and date < ${date}) as cash_n`);

  const opening = await openingBalances(date);
  const t = today();
  const since = date <= t ? await summary(date, t) : null;
  const others = await otherAccounts();

  return {
    date,
    dayBefore,
    before: {
      sales: { count: Number(b.sales_n), total: n(b.sales) },
      orders: { count: Number(b.orders_n), total: n(b.orders) },
      bulk: { count: Number(b.bulk_n), total: n(b.bulk) },
      purchases: { count: Number(b.purchases_n), total: n(b.purchases) },
      wages: { count: Number(b.wages_n), total: n(b.wages) },
      cash: Number(b.cash_n),
    },
    opening,
    since: since && { from: since.from, to: since.to, income: since.income.total, expenses: since.expenses.total, surplus: since.surplus, cash: since.cash.net },
    others: others.map((o) => ({ key: o.key, label: o.label, entries: o.sales.count + o.orders.count + o.bulk.count + o.corporate, toReceive: o.toReceiveTotal })),
  };
}
export type OpeningPreview = Awaited<ReturnType<typeof openingPreview>>;

/** What SUXUS starts with on the opening date: unsold stock, setup, assets, and the dues / capital carried forward. */
export async function openingBalances(date: string) {
  const dayBefore = addDays(date, -1);
  const [b] = await rows<Record<string, unknown>>(sql`select
    (select count(*) from setup_expenses where date < ${date}) as setup_n,
    (select coalesce(sum(amount),0) from setup_expenses where date < ${date}) as setup,
    (select count(*) from setup_expenses where date >= ${date}) as setup_after_n,
    (select coalesce(sum(amount),0) from setup_expenses where date >= ${date}) as setup_after,
    (select coalesce(sum(qty * unit_value),0) from opening_stock) as assets`);
  // Customer dues on SUXUS entries before the date (they carry forward and stay in "Balance to collect")
  const [cd] = await rows<Record<string, unknown>>(sql`select
    (select coalesce(sum(o.total - coalesce((select sum(p.amount) from payments p where p.order_id = o.id and p.date < ${date}), 0)), 0)
       from orders o where o.account = 'suxus' and o.status <> 'Cancelled' and o.date < ${date}
       and not exists (select 1 from corporate_staff cs where cs.order_id = o.id)) as orders,
    (select coalesce(sum(b.total - coalesce((select sum(p.amount) from payments p where p.bulk_order_id = b.id and p.date < ${date}), 0)), 0)
       from bulk_orders b where b.account = 'suxus' and b.status <> 'Cancelled' and b.date < ${date}) as bulk`);

  // Supplier dues on the day before (same rule as Suppliers: opening + bills + setup on credit − paid)
  const sup = await rows<{ name: string; balance: unknown }>(sql`select s.name,
      coalesce(s.opening_balance, 0)
      + coalesce((select sum(p.total - p.paid) from purchases p where p.supplier_id = s.id and p.date < ${date}), 0)
      + coalesce((select sum(e.amount) from setup_expenses e where e.supplier_id = s.id and e.mode = 'Credit (Due)' and e.date < ${date}), 0)
      - coalesce((select sum(sp.amount) from supplier_payments sp where sp.supplier_id = s.id and sp.date < ${date}), 0) as balance
    from suppliers s`);
  const suppliers = sup.map((s) => ({ name: s.name, balance: n(s.balance) })).filter((s) => Math.abs(s.balance) >= 1).sort((a, b) => b.balance - a.balance);

  const value = await stockValuer();
  const capital = await capitalAccount(dayBefore);
  return {
    stock: value(dayBefore),
    stockToday: value(today()),
    setup: { count: Number(b.setup_n), total: n(b.setup) },
    setupAfter: { count: Number(b.setup_after_n), total: n(b.setup_after) },
    assets: n(b.assets),
    customerDues: n(n(cd.orders) + n(cd.bulk)),
    suppliers,
    supplierDues: n(suppliers.reduce((s, x) => s + x.balance, 0)),
    capital: capital.map((c) => ({ name: c.name, total: c.total, withdrawn: c.withdrawn, net: c.net })),
  };
}
export type OpeningBalances = Awaited<ReturnType<typeof openingBalances>>;

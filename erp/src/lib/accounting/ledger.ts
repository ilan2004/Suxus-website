import "server-only";
import { SHORT_CREDIT } from "@/lib/bill-check";
import { SUXUS } from "@/lib/business-account";
import { countsAsSale } from "@/lib/sale-rules";
import { cache } from "react";
import { and, asc, eq, ne, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { features } from "@/lib/db/features";
import { col } from "@/lib/db/ext";
import { getSettings } from "@/lib/settings";
import { corporateList } from "@/lib/corporate-queries";
import { addDays, round2, today } from "@/lib/utils";
import {
  A,
  COMPUTED,
  EMPTY_MAP,
  SYSTEM_ACCOUNTS,
  capitalCode,
  debitNormal,
  defaultAssetAccount,
  defaultCashAccount,
  defaultSetupAccount,
  drawingsCode,
  partnerAccounts,
  type Account,
  type AccountGroup,
  type AccountKind,
  type AccountMap,
  type Source,
} from "./chart";

/*
 * The books, in double entry.
 *
 * Nobody types the everyday journal: every sale, order, payment, purchase, wage, setup expense and capital entry
 * already in the ERP is turned into balanced journal lines here, each time a report is opened. So the ledgers can
 * never drift away from the bills — change a bill and its journal changes with it. Manual journal vouchers
 * (journal_entries) are added for what has no other home: opening balances, depreciation, cash deposited in the
 * bank, corrections.
 *
 * Basis — the same as the Summary page:
 *   - income is booked on the bill / order date (Dr Debtors, Cr Sales); money received clears the debtor;
 *   - purchases, wages and incentive are booked when entered (Cr Creditors / Wages payable / Incentive payable);
 *     payments clear them;
 *   - the Cash Book is the only source for cash and bank: every row is one entry against Cash in hand (mode Cash)
 *     or Bank / UPI (any other mode);
 *   - fabric stock is periodic: purchases are an expense, and the closing stock (from Fabric Stock, as of the date)
 *     is brought back in the Trading account and shown as an asset.
 */

/** party: the customer / institution / supplier a debtor or creditor line belongs to (for ageing and statements). */
export type JLine = { account: string; debit: number; credit: number; note?: string | null; party?: string | null };
export type JEntry = {
  key: string;
  date: string;
  ref: string;
  narration: string;
  source: Source;
  href: string | null;
  lines: JLine[];
  /** journal_entries.id for a manual voucher (editable) */
  manualId?: number;
};

const ACCOUNT_MAP_KEY = "accountMap";

/* ───────────── Chart of accounts (system + partners + added) ───────────── */

export async function getAccountMap(): Promise<AccountMap> {
  const db = await getDb();
  const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, ACCOUNT_MAP_KEY));
  const v = (row?.value ?? {}) as Partial<AccountMap>;
  return { cash: v.cash ?? {}, setup: v.setup ?? {}, asset: v.asset ?? {} };
}
export { ACCOUNT_MAP_KEY };

export async function customAccounts(): Promise<Account[]> {
  if (!(await features()).accounting) return [];
  const db = await getDb();
  const rows = await db.select().from(schema.accounts).orderBy(asc(schema.accounts.code));
  return rows.map((r) => ({ code: r.code, name: r.name, kind: r.kind as AccountKind, group: r.grp as AccountGroup, system: false, active: r.active }));
}

/** Partners from Settings (not "Business Account"). */
export async function partnerNames() {
  const { partner } = (await getSettings()).lists;
  return partner.filter((p) => p !== "Business Account");
}

export async function chartOfAccounts(extraCodes: Iterable<string> = []): Promise<Account[]> {
  const partners = await partnerNames();
  const list: Account[] = [...SYSTEM_ACCOUNTS, ...partners.flatMap(partnerAccounts), ...(await customAccounts())];
  const have = new Set(list.map((a) => a.code));
  for (const code of extraCodes) {
    if (have.has(code)) continue;
    have.add(code);
    if (code.startsWith("CAP:") || code.startsWith("DRW:")) {
      const [cap, drw] = partnerAccounts(code.slice(4));
      list.push(code.startsWith("CAP:") ? cap : drw);
    } else list.push({ code, name: `Unknown account ${code}`, kind: "liability", group: "current", system: false });
  }
  return list.sort((a, b) => sortKey(a.code).localeCompare(sortKey(b.code)));
}
/** CAP:/DRW: accounts sort with the capital accounts (3xxx). */
const sortKey = (code: string) => (code.startsWith("CAP:") ? `3000${code}` : code.startsWith("DRW:") ? `3001${code.slice(4)}` : code);

/* ───────────── Building the journal ───────────── */

const r = (n: number | null | undefined) => round2(Number(n ?? 0));
const CREDIT = "Credit (Due)";
const moneyAccount = (mode: string | null | undefined) => (!mode || mode === "Cash" ? A.cash : A.bank);
const partnerOrOpening = (who: string | null | undefined) => (!who || who === "Business Account" ? A.openingBalances : capitalCode(who));

/** Lines with a negative amount move to the other side; zero lines are dropped. */
function tidy(lines: JLine[]): JLine[] {
  const out: JLine[] = [];
  for (const l of lines) {
    let d = r(l.debit);
    let c = r(l.credit);
    if (d < 0) [c, d] = [c - d, 0];
    if (c < 0) [d, c] = [d - c, 0];
    if (d === 0 && c === 0) continue;
    out.push({ account: l.account, debit: round2(d), credit: round2(c), note: l.note ?? null, ...(l.party ? { party: l.party } : {}) });
  }
  return out;
}
const dr = (account: string, amount: number, note?: string | null, party?: string | null): JLine => ({ account, debit: amount, credit: 0, note, party });
const cr = (account: string, amount: number, note?: string | null, party?: string | null): JLine => ({ account, debit: 0, credit: amount, note, party });
const WALK_IN = "Walk-in customers";

function incomeForWork(workType: string) {
  const w = workType.toLowerCase();
  if (w.includes("alteration")) return A.alteration;
  if (w.includes("bulk") || w.includes("institution")) return A.bulk;
  if (w.includes("readymade")) return A.fabricSales;
  return A.stitching;
}

const istDate = (column: string) => sql<string>`to_char(${sql.raw(column)} at time zone 'Asia/Kolkata', 'YYYY-MM-DD')`;

/** Every journal entry in the books, oldest first. Cached for one request. */
export const allEntries = cache(async (): Promise<JEntry[]> => {
  const db = await getDb();
  const f = await features();
  const map = { ...EMPTY_MAP, ...(await getAccountMap()) };
  const out: JEntry[] = [];
  const push = (e: Omit<JEntry, "lines"> & { lines: JLine[] }) => {
    const lines = tidy(e.lines);
    if (lines.length) out.push({ ...e, lines });
  };
  const S = schema;

  // Fabric bills (not for stitching here — those are inside the order total, unless a partner's capital pays)
  const sales = await db
    .select({ id: S.sales.id, billNo: S.sales.billNo, date: S.sales.date, customerName: S.sales.customerName, discount: S.sales.discount, net: S.sales.net, paymentMode: S.sales.paymentMode, partner: S.sales.partner })
    .from(S.sales)
    .where(and(eq(S.sales.cancelled, false), countsAsSale(), eq(S.sales.account, SUXUS)));
  for (const s of sales) {
    push({
      key: `sale:${s.id}`,
      date: s.date,
      ref: s.billNo,
      narration: `Fabric sold · ${s.customerName ?? "Walk-in"}${s.partner ? ` · paid from ${s.partner}'s capital` : s.paymentMode === CREDIT ? " · on credit" : ""}`,
      source: "sale",
      href: `/sales/${s.id}`,
      // paid from a partner's capital: no cash comes in, the partner's capital goes down instead
      lines: [s.partner ? dr(capitalCode(s.partner), r(s.net)) : dr(A.debtorsCustomers, r(s.net), null, s.customerName || WALK_IN), dr(A.discount, r(s.discount)), cr(A.fabricSales, r(s.net) + r(s.discount))],
    });
  }

  // Stitching / alteration orders, on the order date
  const orders = await db
    .select({
      id: S.orders.id,
      orderNo: S.orders.orderNo,
      date: S.orders.date,
      customerName: S.orders.customerName,
      workType: S.orders.workType,
      fabricAmount: S.orders.fabricAmount,
      discount: S.orders.discount,
      total: S.orders.total,
    })
    .from(S.orders)
    .where(and(ne(S.orders.status, "Cancelled"), eq(S.orders.account, SUXUS)));
  // A staff member's own order billed to his company (Corporate Orders): what he has not paid is owed by the company
  const billedTo = new Map<number, { company: string; paid: number }>();
  if (f.coOrder) {
    const res = await db.execute(
      sql`select cs.order_id as id, co.company_name as company, coalesce((select sum(p.amount) from payments p where p.order_id = cs.order_id), 0) as paid from corporate_staff cs join corporate_orders co on co.id = cs.corporate_order_id where cs.order_id is not null`,
    );
    for (const x of (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as { id: number; company: string; paid: number | string }[])
      billedTo.set(Number(x.id), { company: x.company, paid: Number(x.paid) });
  }
  for (const o of orders) {
    const fabric = r(o.fabricAmount);
    const co = billedTo.get(o.id);
    const debtor = co
      ? [dr(A.debtorsCustomers, r(co.paid), null, o.customerName || WALK_IN), dr(A.debtorsInstitutions, round2(r(o.total) - r(co.paid)), "billed to the company", co.company)]
      : [dr(A.debtorsCustomers, r(o.total), null, o.customerName || WALK_IN)];
    push({
      key: `order:${o.id}`,
      date: o.date,
      ref: o.orderNo,
      narration: `${o.workType} · ${o.customerName ?? "Customer"}`,
      source: "order",
      href: `/orders/${o.id}`,
      lines: [
        ...debtor,
        dr(A.discount, r(o.discount)),
        cr(A.fabricSales, fabric, fabric ? "shop fabric" : null),
        cr(incomeForWork(o.workType), round2(r(o.total) + r(o.discount) - fabric)),
      ],
    });
  }

  // Bulk / institution orders
  const bulk = await db
    .select({ id: S.bulkOrders.id, orderNo: S.bulkOrders.orderNo, date: S.bulkOrders.date, institution: S.bulkOrders.institution, discount: S.bulkOrders.discount, gstAmount: S.bulkOrders.gstAmount, total: S.bulkOrders.total })
    .from(S.bulkOrders)
    .where(and(ne(S.bulkOrders.status, "Cancelled"), eq(S.bulkOrders.account, SUXUS)));
  for (const b of bulk) {
    push({
      key: `bulk:${b.id}`,
      date: b.date,
      ref: b.orderNo,
      narration: `Bulk order · ${b.institution}`,
      source: "bulk",
      href: `/bulk/${b.id}`,
      lines: [
        dr(A.debtorsInstitutions, r(b.total), null, b.institution),
        dr(A.discount, r(b.discount)),
        cr(A.outputGst, r(b.gstAmount)),
        cr(A.bulk, round2(r(b.total) - r(b.gstAmount) + r(b.discount))),
      ],
    });
  }

  // Corporate orders: pieces × rate, billed to the company
  if (f.corporate) {
    for (const co of ((await corporateList()) ?? []).filter((co) => co.account === SUXUS)) {
      push({
        key: `corporate:${co.id}`,
        date: co.date,
        ref: co.orderNo,
        narration: `Corporate order · ${co.companyName} · ${co.ratePieces} pcs × ₹${co.rate}${co.logoTotal ? ` + logos ₹${co.logoTotal}` : ""}`,
        source: "corporate",
        href: `/corporate/${co.id}`,
        // staff stitching orders it pays for are on those orders (owed by the company there) — not counted again here
        lines: [
          dr(A.debtorsInstitutions, round2(co.total - co.ordersDue), null, co.companyName),
          dr(A.discount, co.discount),
          cr(A.corporate, round2(co.rateTotal + co.logoTotal)),
        ],
      });
    }
  }

  // Purchases (supplier bills)
  const supplierNames = new Map((await db.select({ id: S.suppliers.id, name: S.suppliers.name }).from(S.suppliers)).map((s) => [s.id, s.name]));
  const purchases = await db
    .select({ id: S.purchases.id, date: S.purchases.date, supplierId: S.purchases.supplierId, invoiceNo: S.purchases.invoiceNo, description: S.purchases.description, gstAmount: S.purchases.gstAmount, total: S.purchases.total })
    .from(S.purchases);
  for (const p of purchases) {
    const who = p.supplierId ? supplierNames.get(p.supplierId) : null;
    push({
      key: `purchase:${p.id}`,
      date: p.date,
      ref: p.invoiceNo || `PUR-${p.id}`,
      narration: `Purchase${who ? ` · ${who}` : ""}${p.description ? ` · ${p.description}` : ""}`,
      source: "purchase",
      href: p.supplierId ? `/suppliers/${p.supplierId}` : "/purchases",
      lines: [dr(A.purchases, round2(r(p.total) - r(p.gstAmount))), dr(A.inputGst, r(p.gstAmount)), cr(A.creditors, r(p.total), who, who ?? "Unknown supplier")],
    });
  }

  // Supplier payments not made from the business (a partner's own money, or unknown — imported)
  const supPays = await db
    .select({ id: S.supplierPayments.id, date: S.supplierPayments.date, supplierId: S.supplierPayments.supplierId, amount: S.supplierPayments.amount, paidBy: S.supplierPayments.paidBy, ref: S.supplierPayments.ref, mode: S.supplierPayments.mode })
    .from(S.supplierPayments);
  for (const p of supPays) {
    // goods billed but not received: the supplier owes it back — less to pay, less purchase cost (no cash moves)
    if (p.mode === SHORT_CREDIT) {
      const who = supplierNames.get(p.supplierId) ?? "supplier";
      push({
        key: `supplier_payment:${p.id}`,
        date: p.date,
        ref: `SC-${p.id}`,
        narration: `Short received — ${who} owes it back`,
        source: "supplier_payment",
        href: `/suppliers/${p.supplierId}`,
        lines: [dr(A.creditors, r(p.amount), who, who), cr(A.purchases, r(p.amount))],
      });
      continue;
    }
    if (p.paidBy === "Business Account") continue; // through the cash book
    const who = supplierNames.get(p.supplierId) ?? "supplier";
    push({
      key: `supplier_payment:${p.id}`,
      date: p.date,
      ref: p.ref || `SP-${p.id}`,
      narration: p.paidBy ? `Paid ${who} — by ${p.paidBy} (own money)` : `Paid ${who} — paid by not recorded (imported)`,
      source: "supplier_payment",
      href: `/suppliers/${p.supplierId}`,
      lines: [dr(A.creditors, r(p.amount), who, who), cr(p.paidBy ? capitalCode(p.paidBy) : A.suspense, r(p.amount))],
    });
  }

  // Tailor wages earned (paid through the cash book)
  const staffNames = new Map((await db.select({ id: S.staff.id, name: S.staff.name }).from(S.staff)).map((s) => [s.id, s.name]));
  const wages = await db
    .select({ id: S.tailorWages.id, date: S.tailorWages.date, tailorId: S.tailorWages.tailorId, orderNo: S.tailorWages.orderNo, item: S.tailorWages.item, qty: S.tailorWages.qty, amount: S.tailorWages.amount })
    .from(S.tailorWages)
    .where(eq(S.tailorWages.account, SUXUS));
  for (const w of wages) {
    const who = staffNames.get(w.tailorId) ?? "tailor";
    push({
      key: `wage:${w.id}`,
      date: w.date,
      ref: w.orderNo || `W-${w.id}`,
      narration: `Wage · ${who} · ${w.qty} × ${w.item}`,
      source: "wage",
      href: "/wages",
      lines: [dr(A.wages, r(w.amount)), cr(A.wagesPayable, r(w.amount), who)],
    });
  }

  // Incentive (booked at the end of its period)
  const incentives = await db
    .select({ id: S.incentivePayouts.id, fromDate: S.incentivePayouts.fromDate, toDate: S.incentivePayouts.toDate, staffId: S.incentivePayouts.staffId, incentive: S.incentivePayouts.incentive })
    .from(S.incentivePayouts);
  for (const i of incentives) {
    const who = staffNames.get(i.staffId) ?? "staff";
    push({
      key: `incentive:${i.id}`,
      date: i.toDate,
      ref: `INC-${i.id}`,
      narration: `Incentive · ${who}`,
      source: "incentive",
      href: `/incentive?from=${i.fromDate}&to=${i.toDate}`,
      lines: [dr(A.incentive, r(i.incentive)), cr(A.incentivePayable, r(i.incentive), who)],
    });
  }

  // Setup expenses: paid by a partner → his capital; on credit → the supplier; from the business → the cash book
  const setup = await db
    .select({
      id: S.setupExpenses.id,
      date: S.setupExpenses.date,
      category: S.setupExpenses.category,
      description: S.setupExpenses.description,
      paidTo: S.setupExpenses.paidTo,
      paidBy: S.setupExpenses.paidBy,
      amount: S.setupExpenses.amount,
      mode: S.setupExpenses.mode,
      billNo: S.setupExpenses.billNo,
    })
    .from(S.setupExpenses);
  const setupAccount = (category: string) => map.setup[category] ?? defaultSetupAccount(category);
  const setupById = new Map(setup.map((s) => [s.id, s]));
  for (const s of setup) {
    const amount = r(s.amount);
    const credit = s.mode === CREDIT;
    const business = s.paidBy === "Business Account";
    if (business && !credit && amount > 0) continue; // the cash book has it
    const against = credit ? A.creditors : business ? A.suspense : capitalCode(s.paidBy);
    push({
      key: `setup:${s.id}`,
      date: s.date,
      ref: s.billNo || `SE-${s.id}`,
      narration: `${s.category}${s.description ? ` · ${s.description}` : ""}${s.paidTo ? ` · ${s.paidTo}` : ""}${credit ? " · on credit" : business ? " · return (not in the cash book)" : ` · paid by ${s.paidBy}`}`,
      source: "setup",
      href: "/setup-expenses",
      lines: [dr(setupAccount(s.category), amount), cr(against, amount, credit ? s.paidTo : null, credit ? s.paidTo || "Unknown supplier" : null)],
    });
  }

  // Assets and stock the partners brought in (Opening Stock)
  const opening = await db
    .select({
      id: S.openingStock.id,
      assetType: S.openingStock.assetType,
      description: S.openingStock.description,
      qty: S.openingStock.qty,
      unitValue: S.openingStock.unitValue,
      ownedBy: S.openingStock.ownedBy,
      valuationDate: S.openingStock.valuationDate,
      day: istDate(`"opening_stock"."created_at"`),
    })
    .from(S.openingStock);
  for (const o of opening) {
    const value = round2(r(o.qty) * r(o.unitValue));
    push({
      key: `opening_stock:${o.id}`,
      date: o.valuationDate ?? o.day,
      ref: `OS-${o.id}`,
      narration: `${o.assetType} · ${o.description} — brought in by ${o.ownedBy}`,
      source: "opening_stock",
      href: "/opening-stock",
      lines: [dr(map.asset[o.assetType] ?? defaultAssetAccount(o.assetType), value), cr(partnerOrOpening(o.ownedBy), value)],
    });
  }

  // Fabric rolls a partner brought in (valued at their first entry, like the Capital Account)
  const partnerCloth = await db
    .select({
      id: S.fabrics.id,
      code: S.fabrics.code,
      brand: S.fabrics.brand,
      broughtInBy: S.fabrics.broughtInBy,
      purchaseDate: S.fabrics.purchaseDate,
      purchaseMtr: S.fabrics.purchaseMtr,
      costPerMtr: S.fabrics.costPerMtr,
      day: istDate(`"fabrics"."created_at"`),
      ...(f.stock ? { openingMtr: col.fabricOpeningMtr, openingCost: col.fabricOpeningCost } : {}),
    })
    .from(S.fabrics)
    .where(sql`${S.fabrics.broughtInBy} is not null and ${S.fabrics.broughtInBy} <> ''`);
  for (const c of partnerCloth) {
    const row = c as typeof c & { openingMtr?: number | null; openingCost?: number | null };
    const value = round2((row.openingMtr ?? r(c.purchaseMtr)) * (row.openingCost ?? r(c.costPerMtr)));
    push({
      key: `partner_fabric:${c.id}`,
      date: c.purchaseDate ?? c.day,
      ref: c.code,
      narration: `Fabric ${c.code} · ${c.brand} — brought in by ${c.broughtInBy}`,
      source: "partner_fabric",
      href: `/fabrics/${c.id}`,
      lines: [dr(A.partnerStock, value), cr(partnerOrOpening(c.broughtInBy), value)],
    });
  }

  // The cash book: every row moves Cash in hand (mode Cash) or Bank / UPI (other modes)
  const payRows = await db.select({ id: S.payments.id, kind: S.payments.kind, orderId: S.payments.orderId, bulkOrderId: S.payments.bulkOrderId }).from(S.payments);
  const payKinds = new Map(payRows.map((p) => [p.id, p.kind === "bulk" || p.bulkOrderId ? "bulk" : "order"]));
  // Who each cash-book row is from / to, so debtors and creditors can be aged by party
  const orderParty = new Map((await db.select({ id: S.orders.id, name: S.orders.customerName }).from(S.orders)).map((o) => [o.id, o.name || WALK_IN]));
  const bulkParty = new Map((await db.select({ id: S.bulkOrders.id, name: S.bulkOrders.institution }).from(S.bulkOrders)).map((o) => [o.id, o.name]));
  const saleParty = new Map((await db.select({ id: S.sales.id, name: S.sales.customerName }).from(S.sales)).map((o) => [o.id, o.name || WALK_IN]));
  const payParty = new Map(payRows.map((p) => [p.id, p.bulkOrderId ? bulkParty.get(p.bulkOrderId) : p.orderId ? orderParty.get(p.orderId) : null]));
  const purchaseParty = new Map(purchases.map((p) => [p.id, p.supplierId ? supplierNames.get(p.supplierId) : null]));
  const supPayParty = new Map(supPays.map((p) => [p.id, supplierNames.get(p.supplierId) ?? null]));
  const corpPayParty = new Map<number, string>();
  if (f.corporate) {
    const corpNames = new Map(((await corporateList()) ?? []).map((co) => [co.id, co.companyName]));
    for (const p of await db.select({ id: S.corporatePayments.id, orderId: S.corporatePayments.corporateOrderId }).from(S.corporatePayments)) {
      const n = corpNames.get(p.orderId);
      if (n) corpPayParty.set(p.id, n);
    }
  }
  const cash = await db
    .select({
      id: S.cashBook.id,
      date: S.cashBook.date,
      particulars: S.cashBook.particulars,
      category: S.cashBook.category,
      amountIn: S.cashBook.amountIn,
      amountOut: S.cashBook.amountOut,
      mode: S.cashBook.mode,
      partner: S.cashBook.partner,
      remarks: S.cashBook.remarks,
      source: S.cashBook.source,
      sourceId: S.cashBook.sourceId,
    })
    .from(S.cashBook)
    .where(eq(S.cashBook.account, SUXUS));
  for (const row of cash) {
    const amtIn = r(row.amountIn);
    const amtOut = r(row.amountOut);
    const counter = (dir: "in" | "out"): string => {
      switch (row.source) {
        case "sale":
          return A.debtorsCustomers;
        case "payment":
          return payKinds.get(row.sourceId ?? 0) === "bulk" ? A.debtorsInstitutions : A.debtorsCustomers;
        case "corporate_payment":
          return A.debtorsInstitutions;
        case "purchase":
        case "supplier_payment":
          return A.creditors;
        case "wage":
        case "wage_payment":
          return A.wagesPayable;
        case "incentive":
          return A.incentivePayable;
        case "setup": {
          const s = setupById.get(row.sourceId ?? 0);
          return s ? setupAccount(s.category) : setupAccount(row.category);
        }
        case null:
        case undefined:
          if (row.category === "Capital Introduced") return row.partner ? capitalCode(row.partner) : A.suspense;
          if (row.category === "Owner Withdrawal") return row.partner ? drawingsCode(row.partner) : A.suspense;
          return map.cash[row.category] ?? defaultCashAccount(row.category, dir);
        default:
          return A.suspense;
      }
    };
    const money = moneyAccount(row.mode);
    const id = row.sourceId ?? 0;
    const party =
      row.source === "sale"
        ? saleParty.get(id)
        : row.source === "payment"
          ? payParty.get(id)
          : row.source === "corporate_payment"
            ? corpPayParty.get(id)
            : row.source === "purchase"
              ? purchaseParty.get(id)
              : row.source === "supplier_payment"
                ? supPayParty.get(id)
                : null;
    const lines: JLine[] = [];
    if (amtIn) lines.push(dr(money, amtIn, row.mode), cr(counter("in"), amtIn, null, party));
    if (amtOut) lines.push(dr(counter("out"), amtOut, null, party), cr(money, amtOut, row.mode));
    push({
      key: `cash:${row.id}`,
      date: row.date,
      ref: `CB-${row.id}`,
      narration: `${row.particulars}${row.partner ? ` · ${row.partner}` : ""}${row.remarks ? ` · ${row.remarks}` : ""}`,
      source: "cash",
      href: `/cash-book?from=${row.date}&to=${row.date}`,
      lines,
    });
  }

  // Manual journal vouchers
  if (f.accounting) {
    const J = S.journalEntries;
    const entries = (
      await db
        .select({ id: J.id, entryNo: J.entryNo, date: J.date, narration: J.narration, ...(f.journalStatus ? { status: J.status } : {}) })
        .from(J)
    ).filter((e) => ((e as { status?: string }).status ?? "Posted") === "Posted");
    const lines = await db.select().from(S.journalLines).orderBy(asc(S.journalLines.id));
    const byEntry = new Map<number, JLine[]>();
    for (const l of lines) {
      const list = byEntry.get(l.entryId) ?? [];
      list.push({ account: l.accountCode, debit: r(l.debit), credit: r(l.credit), note: l.note });
      byEntry.set(l.entryId, list);
    }
    for (const e of entries) {
      push({
        key: `journal:${e.id}`,
        date: e.date,
        ref: e.entryNo,
        narration: e.narration,
        source: "journal",
        href: null,
        lines: byEntry.get(e.id) ?? [],
        manualId: e.id,
      });
    }
  }

  // Opening balance of a bank / cash account (Finance → Bank accounts), on its opening date
  if (f.banking) {
    for (const b of await db
      .select({ code: S.bankAccounts.accountCode, amount: S.bankAccounts.openingBalance, date: S.bankAccounts.openingDate, bank: S.bankAccounts.bankName, day: istDate(`"bank_accounts"."created_at"`) })
      .from(S.bankAccounts)) {
      const amount = r(b.amount);
      if (!amount) continue;
      push({
        key: `bank_opening:${b.code}`,
        date: b.date ?? b.day,
        ref: `OB-${b.code}`,
        narration: `Opening balance${b.bank ? ` · ${b.bank}` : ""}`,
        source: "bank_opening",
        href: `/finance/bank-accounts/${encodeURIComponent(b.code)}`,
        lines: [dr(b.code, amount), cr(A.openingBalances, amount)],
      });
    }
  }

  // Money owed to suppliers before the books started — dated on the first day of the books
  const openings = await db
    .select({ id: S.suppliers.id, name: S.suppliers.name, openingBalance: S.suppliers.openingBalance, day: istDate(`"suppliers"."created_at"`) })
    .from(S.suppliers)
    .where(ne(S.suppliers.openingBalance, 0));
  const firstDay = out.reduce((m, e) => (e.date < m ? e.date : m), today());
  for (const s of openings) {
    push({
      key: `supplier_opening:${s.id}`,
      date: s.day < firstDay ? s.day : firstDay,
      ref: `OB-S${s.id}`,
      narration: `Opening balance owed · ${s.name}`,
      source: "supplier_opening",
      href: `/suppliers/${s.id}`,
      lines: [dr(A.openingBalances, r(s.openingBalance)), cr(A.creditors, r(s.openingBalance), s.name, s.name)],
    });
  }

  const order: Record<Source, number> = {
    supplier_opening: 0,
    opening_stock: 1,
    partner_fabric: 2,
    setup: 3,
    purchase: 4,
    sale: 5,
    order: 6,
    bulk: 7,
    corporate: 8,
    wage: 9,
    incentive: 10,
    supplier_payment: 11,
    cash: 12,
    bank_opening: 0,
    journal: 13,
  };
  return out.sort((a, b) => a.date.localeCompare(b.date) || order[a.source] - order[b.source] || a.key.localeCompare(b.key, undefined, { numeric: true }));
});

/* ───────────── Fabric stock on any date ───────────── */

/**
 * Value of the fabric in stock at the end of a day: (bought up to that day − sold up to that day) × cost per metre.
 * Bought = the first lot (on its purchase date) + Add stock / Adjust stock movements up to that day.
 * Today's value is the same as Fabric Stock's (active fabrics, balance × cost per metre).
 */
export const stockValuer = cache(async () => {
  const db = await getDb();
  const f = await features();
  const S = schema;
  const fabrics = await db
    .select({
      id: S.fabrics.id,
      purchaseMtr: S.fabrics.purchaseMtr,
      costPerMtr: S.fabrics.costPerMtr,
      purchaseDate: S.fabrics.purchaseDate,
      day: istDate(`"fabrics"."created_at"`),
      ...(f.stock ? { openingCost: col.fabricOpeningCost } : {}),
    })
    .from(S.fabrics)
    .where(eq(S.fabrics.active, true));
  type Move = { date: string; metres: number; rateAfter: number | null };
  const moves = new Map<number, Move[]>();
  if (f.stock) {
    const rows = await db
      .select({ fabricId: S.fabricStockMoves.fabricId, date: S.fabricStockMoves.date, metres: S.fabricStockMoves.metres, rateAfter: S.fabricStockMoves.rateAfter })
      .from(S.fabricStockMoves)
      .orderBy(asc(S.fabricStockMoves.date), asc(S.fabricStockMoves.id));
    for (const m of rows) {
      const list = moves.get(m.fabricId) ?? [];
      list.push({ date: m.date, metres: r(m.metres), rateAfter: m.rateAfter == null ? null : r(m.rateAfter) });
      moves.set(m.fabricId, list);
    }
  }
  const sold = new Map<number, { date: string; metres: number }[]>();
  const soldRows = await db
    .select({ fabricId: S.saleItems.fabricId, date: S.sales.date, metres: sql<number>`sum(${S.saleItems.metres})`.mapWith(Number) })
    .from(S.saleItems)
    .innerJoin(S.sales, eq(S.sales.id, S.saleItems.saleId))
    .where(and(eq(S.sales.cancelled, false), sql`${S.saleItems.fabricId} is not null`))
    .groupBy(S.saleItems.fabricId, S.sales.date);
  for (const s of soldRows) {
    const list = sold.get(s.fabricId!) ?? [];
    list.push({ date: s.date, metres: s.metres });
    sold.set(s.fabricId!, list);
  }

  const memo = new Map<string, number>();
  return (day: string) => {
    const hit = memo.get(day);
    if (hit != null) return hit;
    let total = 0;
    for (const fab of fabrics) {
      const ms = moves.get(fab.id) ?? [];
      const firstLot = r(fab.purchaseMtr) - ms.reduce((s, m) => s + m.metres, 0);
      const firstDay = fab.purchaseDate && fab.purchaseDate < fab.day ? fab.purchaseDate : fab.day;
      let bought = firstDay <= day ? firstLot : 0;
      let rate: number | null = null;
      let later = false;
      for (const m of ms) {
        if (m.date <= day) {
          bought += m.metres;
          if (m.rateAfter != null) rate = m.rateAfter;
        } else later = true;
      }
      const soldMtr = (sold.get(fab.id) ?? []).reduce((s, x) => s + (x.date <= day ? x.metres : 0), 0);
      const balance = round2(bought - soldMtr);
      if (!balance) continue;
      const opening = (fab as typeof fab & { openingCost?: number | null }).openingCost;
      const cost = later ? (rate ?? opening ?? r(fab.costPerMtr)) : r(fab.costPerMtr);
      total += Math.round(balance * cost);
    }
    total = round2(total);
    memo.set(day, total);
    return total;
  };
});

/* ───────────── Balances and reports ───────────── */

type Totals = { debit: number; credit: number };
function sumLines(entries: JEntry[], from: string | null, to: string) {
  const m = new Map<string, Totals>();
  for (const e of entries) {
    if (e.date > to || (from && e.date < from)) continue;
    for (const l of e.lines) {
      const t = m.get(l.account) ?? { debit: 0, credit: 0 };
      t.debit += l.debit;
      t.credit += l.credit;
      m.set(l.account, t);
    }
  }
  for (const t of m.values()) {
    t.debit = round2(t.debit);
    t.credit = round2(t.credit);
  }
  return m;
}
/** Balance in the account's normal direction (a debtor's balance is positive when he owes us). */
const normal = (a: Account, t: Totals | undefined) => (t ? round2(debitNormal(a.kind) ? t.debit - t.credit : t.credit - t.debit) : 0);

export async function firstBookDate() {
  const e = await allEntries();
  return e[0]?.date ?? today();
}

export type TBRow = { account: Account; debit: number; credit: number };
export async function trialBalance(to: string) {
  const entries = await allEntries();
  const sums = sumLines(entries, null, to);
  const chart = await chartOfAccounts(sums.keys());
  const rows: TBRow[] = [];
  for (const a of chart) {
    const t = sums.get(a.code);
    if (!t) continue;
    const net = round2(t.debit - t.credit);
    if (!net) continue;
    rows.push({ account: a, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 });
  }
  const valueStock = await stockValuer();
  return {
    to,
    rows,
    debit: round2(rows.reduce((s, x) => s + x.debit, 0)),
    credit: round2(rows.reduce((s, x) => s + x.credit, 0)),
    closingStock: valueStock(to),
  };
}

export type PLLine = { account: Account; amount: number };
export async function profitAndLoss(from: string, to: string) {
  const entries = await allEntries();
  const sums = sumLines(entries, from, to);
  const chart = await chartOfAccounts(sums.keys());
  const valueStock = await stockValuer();
  const pick = (kind: AccountKind, group: AccountGroup): PLLine[] =>
    chart
      .filter((a) => a.kind === kind && a.group === group)
      .map((a) => ({ account: a, amount: normal(a, sums.get(a.code)) }))
      .filter((l) => l.amount !== 0);
  const sales = pick("income", "sales");
  const direct = pick("expense", "direct");
  const otherIncome = pick("income", "other");
  const indirect = pick("expense", "indirect");
  const total = (ls: PLLine[]) => round2(ls.reduce((s, l) => s + l.amount, 0));
  const openingStock = valueStock(addDays(from, -1));
  const closingStock = valueStock(to);
  const grossProfit = round2(total(sales) + closingStock - openingStock - total(direct));
  const netProfit = round2(grossProfit + total(otherIncome) - total(indirect));
  return {
    from,
    to,
    sales,
    direct,
    otherIncome,
    indirect,
    totals: { sales: total(sales), direct: total(direct), otherIncome: total(otherIncome), indirect: total(indirect) },
    openingStock,
    closingStock,
    grossProfit,
    netProfit,
  };
}
export type ProfitLoss = Awaited<ReturnType<typeof profitAndLoss>>;

export type BSLine = { account: Account; amount: number; href?: string };
export async function balanceSheet(to: string) {
  const entries = await allEntries();
  const sums = sumLines(entries, null, to);
  const chart = await chartOfAccounts(sums.keys());
  const valueStock = await stockValuer();
  const closingStock = valueStock(to);
  const bal = (a: Account) => normal(a, sums.get(a.code));
  const byCode = new Map(chart.map((a) => [a.code, a]));

  const fixed: BSLine[] = [];
  const current: BSLine[] = [];
  const liabilities: BSLine[] = [];
  for (const a of chart) {
    if (COMPUTED.has(a.code)) continue;
    const v = bal(a);
    if (!v) continue;
    if (a.kind === "asset") (a.group === "fixed" ? fixed : current).push({ account: a, amount: v });
    else if (a.kind === "liability") liabilities.push({ account: a, amount: v });
  }
  if (closingStock) current.unshift({ account: byCode.get(A.stock)!, amount: closingStock });

  // Capital: each partner's capital less drawings, opening balances, and the profit to date
  const partners = new Set<string>(await partnerNames());
  for (const code of sums.keys()) if (code.startsWith("CAP:") || code.startsWith("DRW:")) partners.add(code.slice(4));
  const capital = [...partners]
    .map((p) => {
      const cap = byCode.get(capitalCode(p));
      const drw = byCode.get(drawingsCode(p));
      const introduced = cap ? bal(cap) : 0;
      const drawings = drw ? -bal(drw) : 0; // drawings are a debit on a capital-type account
      return { partner: p, introduced, drawings, net: round2(introduced - drawings) };
    })
    .filter((p) => p.introduced || p.drawings);
  const otherCapital: BSLine[] = chart
    .filter((a) => a.kind === "equity" && !a.code.startsWith("CAP:") && !a.code.startsWith("DRW:") && !COMPUTED.has(a.code))
    .map((a) => ({ account: a, amount: bal(a) }))
    .filter((l) => l.amount);

  // Profit to date: every income and expense line up to the date, plus the stock still on hand
  let profit = closingStock;
  for (const a of chart) {
    if (a.kind !== "income" && a.kind !== "expense") continue;
    const v = bal(a);
    profit += a.kind === "income" ? v : -v;
  }
  profit = round2(profit);

  const total = (ls: { amount: number }[]) => round2(ls.reduce((s, l) => s + l.amount, 0));
  const assets = round2(total(fixed) + total(current));
  const capitalTotal = round2(capital.reduce((s, c) => s + c.net, 0) + total(otherCapital) + profit);
  const liabilityTotal = total(liabilities);
  return {
    to,
    fixed,
    current,
    liabilities,
    capital,
    otherCapital,
    profit,
    closingStock,
    totals: { fixed: total(fixed), current: total(current), assets, liabilities: liabilityTotal, capital: capitalTotal, both: round2(liabilityTotal + capitalTotal) },
    difference: round2(assets - liabilityTotal - capitalTotal),
  };
}
export type BalanceSheet = Awaited<ReturnType<typeof balanceSheet>>;

export type LedgerRow = { key: string; date: string; ref: string; narration: string; source: Source; href: string | null; against: string; debit: number; credit: number; balance: number; manualId?: number };
export async function ledger(code: string, from: string, to: string) {
  const entries = await allEntries();
  const chart = await chartOfAccounts([code]);
  const account = chart.find((a) => a.code === code)!;
  const names = new Map(chart.map((a) => [a.code, a.name]));
  const sign = debitNormal(account.kind) ? 1 : -1;
  let opening = 0;
  const rows: LedgerRow[] = [];
  let running = 0;
  let debit = 0;
  let credit = 0;
  for (const e of entries) {
    if (e.date > to) break;
    const mine = e.lines.filter((l) => l.account === code);
    if (!mine.length) continue;
    const d = round2(mine.reduce((s, l) => s + l.debit, 0));
    const c = round2(mine.reduce((s, l) => s + l.credit, 0));
    if (e.date < from) {
      opening += sign * (d - c);
      continue;
    }
    if (!rows.length) running = opening;
    running = round2(running + sign * (d - c));
    debit += d;
    credit += c;
    const others = [...new Set(e.lines.filter((l) => l.account !== code).map((l) => names.get(l.account) ?? l.account))];
    rows.push({
      key: e.key,
      date: e.date,
      ref: e.ref,
      narration: [e.narration, ...mine.map((l) => l.note).filter(Boolean)].join(" · "),
      source: e.source,
      href: e.href,
      against: others.join(", "),
      debit: d,
      credit: c,
      balance: running,
      manualId: e.manualId,
    });
  }
  opening = round2(opening);
  return { account, opening, rows, debit: round2(debit), credit: round2(credit), closing: round2(opening + sign * (debit - credit)) };
}
export type Ledger = Awaited<ReturnType<typeof ledger>>;

/** Account balances on a date, for the chart of accounts page. */
export async function accountBalances(to: string) {
  const sums = sumLines(await allEntries(), null, to);
  const chart = await chartOfAccounts(sums.keys());
  const valueStock = await stockValuer();
  const bs = await balanceSheet(to);
  return chart.map((a) => ({
    ...a,
    balance: a.code === A.stock ? valueStock(to) : a.code === A.profitLoss ? bs.profit : normal(a, sums.get(a.code)),
  }));
}

/** Day book: the entries of a period (newest first is up to the page). */
export async function journal(from: string, to: string) {
  const entries = (await allEntries()).filter((e) => e.date >= from && e.date <= to);
  const codes = new Set<string>();
  for (const e of entries) for (const l of e.lines) codes.add(l.account);
  const chart = await chartOfAccounts(codes);
  return { entries, names: Object.fromEntries(chart.map((a) => [a.code, a.name])) as Record<string, string> };
}

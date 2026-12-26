import "server-only";
import { asc, desc, eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { features } from "@/lib/db/features";
import { can, type Perm, type Role } from "@/lib/permissions";
import { bulkList, cashBookRows, fabricsWithStock, getBulkFull, getOrderFull, getSaleFull, ordersWithBalance, purchasePaymentStatus, purchasesList, qualityTexts, salesList, suppliersWithBalance } from "@/lib/queries";
import { descriptionOf } from "@/lib/item-description";
import { capitalAccount, incentiveFor, summary } from "@/lib/reports";
import { corporateList, corporateOrder, embroideryBatches } from "@/lib/corporate-queries";
import { poFull, poList, requestFull, requestList } from "@/lib/procurement";
import { webOrder, webOrderList } from "@/lib/web-orders";
import { tryonEnquiries } from "@/lib/tryon-admin";
import { threadStock } from "@/lib/thread";
import { otherAccounts, periodWithOpening } from "@/lib/opening";
import { accountBalances, balanceSheet, journal, ledger, profitAndLoss, trialBalance } from "@/lib/accounting/ledger";
import { ageing, cashFlowReport } from "@/lib/accounting/mercon";
import { today } from "@/lib/utils";

/**
 * What an AI app may read — the same lists as the ERP's own pages, with the same limits: `perm` is the permission the
 * page asks for, and money a page hides from a role is left out here too (left out, not shown as 0). Reading only.
 * When a page's permission changes, change it here as well.
 */

type Row = Record<string, unknown>;
type Ctx = { role: Role; from?: string; to?: string };
export type Dataset = {
  about: string;
  perm?: Perm;
  /** the column `from` / `to` filter on */
  date?: string;
  /** the number people use (FS-0001, SO-0001 …) — get_record accepts it as well as the id */
  no?: string;
  /** columns added up over everything that matched */
  sum?: string[];
  /** the page of one record, for links */
  page?: (r: Row) => string;
  list: (c: Ctx) => Promise<Row[]>;
  /** more detail for one record; without it the list row is the record */
  get?: (id: number, c: Ctx) => Promise<Row | null>;
};

const S = schema;
const without = <T extends object>(r: T, keys: string[]): Row => Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k)));
const strip = <T extends object>(rows: T[], keys: string[]) => rows.map((r) => without(r, keys));

/** As on the Suppliers page: balances and notes only with "money". */
const SUPPLIER_MONEY = ["billed", "paidAtBill", "paidLater", "setupPaid", "setupCredit", "openingBalance", "owed", "paid", "balance", "lastPaid", "lastMode", "notes"];
const PURCHASE_MONEY = ["rate", "taxable", "gstPct", "gstAmount", "total", "paid", "paidLater", "due", "payStatus", "discount", "otherCharges", "roundOff", "amount"];
const FABRIC_COST = ["costPerMtr", "openingCostPerMtr", "stockValue", "totalCost", "broughtInBy"];
const FABRIC_INTERNAL = ["photoUrls", "thumbUrls", "photoOriginalUrls", "thumbnailUrl", "secondaryHexes", "colourSources", "patternMmSource", "mrpSource"];
/** Supplier prices, our price to the customer and margins on supplier orders: "prices". */
const PROCUREMENT_PRICES = ["supplierRate", "sellingRate", "rate", "amount", "total"];

async function supplierRows(c: Ctx): Promise<Row[]> {
  const rows = await suppliersWithBalance();
  return can(c.role, "money") ? rows : strip(rows, SUPPLIER_MONEY);
}
async function purchaseRows(c: Ctx) {
  const costs = can(c.role, "costs");
  const [rows, status] = await Promise.all([purchasesList(), costs ? purchasePaymentStatus() : null]);
  return rows.map(({ billFiles, ...r }) => {
    const st = status?.get(r.id);
    const full = { ...r, hasBillPhoto: billFiles.length > 0, ...(st ? { paidLater: st.paidLater, paid: st.paid, due: st.due, payStatus: st.status } : {}) };
    return costs ? full : without(full, PURCHASE_MONEY);
  });
}
async function fabricRows(c: Ctx) {
  const [rows, texts] = await Promise.all([fabricsWithStock(), qualityTexts()]);
  return rows.map((f) => without({ ...f, itemDescription: descriptionOf(f, texts), photo: f.photoUrls[0] ?? null, photos: f.photoUrls.length }, can(c.role, "costs") ? FABRIC_INTERNAL : [...FABRIC_INTERNAL, ...FABRIC_COST]));
}
async function stockMoves(c: Ctx, fabricId?: number) {
  const m = S.fabricStockMoves;
  const db = await getDb();
  const rows = await db
    .select({ id: m.id, date: m.date, kind: m.kind, fabricId: m.fabricId, code: S.fabrics.code, unit: S.fabrics.unit, quantity: m.metres, rate: m.rate, supplier: S.suppliers.name, billNo: m.billNo, remarks: m.remarks, boughtAfter: m.boughtAfter, balanceAfter: m.balanceAfter, rateBefore: m.rateBefore, rateAfter: m.rateAfter, createdBy: m.createdBy })
    .from(m)
    .innerJoin(S.fabrics, eq(S.fabrics.id, m.fabricId))
    .leftJoin(S.suppliers, eq(S.suppliers.id, m.supplierId))
    .where(fabricId ? eq(m.fabricId, fabricId) : undefined)
    .orderBy(desc(m.id));
  return can(c.role, "costs") ? rows : strip(rows, ["rate", "rateBefore", "rateAfter"]);
}
async function measurementRows(customerId?: number) {
  const db = await getDb();
  const m = S.measurements;
  const { wearers } = await features();
  return db
    .select({
      id: m.id,
      date: m.date,
      customerId: m.customerId,
      customer: S.customers.name,
      phone: S.customers.phone,
      person: wearers ? sql<string | null>`(select case when w.is_self then c.name else w.name end from measurements mm join wearers w on w.id = mm.wearer_id join customers c on c.id = w.customer_id where mm.id = ${m.id})` : sql<string | null>`null`,
      garmentType: m.garmentType,
      size: m.size,
      fit: m.fit,
      inches: m.values,
      remarks: m.remarks,
    })
    .from(m)
    .innerJoin(S.customers, eq(S.customers.id, m.customerId))
    .where(customerId ? eq(m.customerId, customerId) : undefined)
    .orderBy(desc(m.date), desc(m.id));
}
async function customerRows() {
  const db = await getDb();
  const res = await db.execute(sql`
    select c.id, c.code, c.name, c.phone, c.alt_phone as "altPhone", c.place, c.type, c.first_visit::text as "firstVisit", c.remarks,
      (select count(*) from orders o where o.customer_id = c.id)::int as orders,
      (select count(*) from sales s where s.customer_id = c.id and not s.cancelled)::int as bills,
      (coalesce((select sum(s.net) from sales s where s.customer_id = c.id and not s.cancelled and not s.stitching_here), 0)
        + coalesce((select sum(o.total) from orders o where o.customer_id = c.id and o.status <> 'Cancelled'), 0))::float8 as spent,
      (coalesce((select sum(o.total) from orders o where o.customer_id = c.id and o.status <> 'Cancelled'), 0)
        - coalesce((select sum(p.amount) from payments p join orders o on o.id = p.order_id where o.customer_id = c.id and o.status <> 'Cancelled'), 0))::float8 as due
    from customers c order by c.id desc`);
  return (Array.isArray(res) ? res : (res as unknown as { rows: Row[] }).rows) as Row[];
}

export const DATASETS = {
  suppliers: {
    about: "Suppliers: contact, UPI / bank, what they supply; with money access also billed, paid and balance due",
    sum: ["billed", "paid", "balance"],
    page: (r) => `/suppliers/${r.id}`,
    list: supplierRows,
    get: async (id, c) => {
      const s = (await supplierRows(c)).find((x) => x.id === id);
      if (!s) return null;
      const purchases = (await purchaseRows(c)).filter((p) => p.supplierId === id);
      if (!can(c.role, "money")) return { ...s, purchases };
      const db = await getDb();
      return { ...s, purchases, payments: await db.select().from(S.supplierPayments).where(eq(S.supplierPayments.supplierId, id)).orderBy(desc(S.supplierPayments.date)) };
    },
  },
  supplier_payments: {
    about: "Payments made to suppliers after the purchase",
    perm: "money",
    date: "date",
    sum: ["amount"],
    list: async () => {
      const p = S.supplierPayments;
      return (await getDb()).select({ id: p.id, date: p.date, supplierId: p.supplierId, supplier: S.suppliers.name, amount: p.amount, mode: p.mode, ref: p.ref, paidBy: p.paidBy, note: p.note, createdBy: p.createdBy }).from(p).innerJoin(S.suppliers, eq(S.suppliers.id, p.supplierId)).orderBy(desc(p.date), desc(p.id));
    },
  },
  purchases: {
    about: "Supplier bills (what was bought); one record also lists the bill's lines. Rates and totals only with cost access",
    date: "date",
    sum: ["total", "paid", "due"],
    page: () => "/purchases",
    list: purchaseRows,
    get: async (id, c) => {
      const p = (await purchaseRows(c)).find((x) => x.id === id);
      if (!p) return null;
      const l = S.purchaseLines;
      const lines = await (await getDb())
        .select({ lineNo: l.lineNo, description: l.description, qty: l.qty, unit: l.unit, rate: l.rate, amount: l.amount, shortQty: l.shortQty, fabricId: l.fabricId, fabricCode: S.fabrics.code, shade: S.fabrics.shade })
        .from(l)
        .leftJoin(S.fabrics, eq(S.fabrics.id, l.fabricId))
        .where(eq(l.purchaseId, id))
        .orderBy(asc(l.lineNo), asc(l.id));
      return { ...p, lines: can(c.role, "costs") ? lines : strip(lines, PURCHASE_MONEY) };
    },
  },
  fabrics: {
    about: "Fabric stock: code, quality, shade, pattern, selling price, MRP, bought / sold / balance (in metres, or pieces when unit = piece). One record adds its sales and stock movements. Cost and stock value only with cost access",
    no: "code",
    sum: ["stockValue"],
    page: (r) => `/fabrics/${r.id}`,
    list: fabricRows,
    get: async (id, c) => {
      const f = (await fabricRows(c)).find((x) => x.id === id);
      if (!f) return null;
      const db = await getDb();
      const [sold, moves] = await Promise.all([
        db.select({ billNo: S.sales.billNo, date: S.sales.date, customer: S.sales.customerName, quantity: S.saleItems.metres, rate: S.saleItems.rate, amount: S.saleItems.amount, cancelled: S.sales.cancelled }).from(S.saleItems).innerJoin(S.sales, eq(S.sales.id, S.saleItems.saleId)).where(eq(S.saleItems.fabricId, id)).orderBy(desc(S.sales.id)),
        stockMoves(c, id),
      ]);
      return { ...f, sales: sold, stockMovements: moves };
    },
  },
  stock_movements: { about: "Stock added to or corrected on fabrics", date: "date", list: (c) => stockMoves(c) },
  sales: {
    about: "Fabric bills (FS-…), website fabric orders included (soldBy / createdBy Website). One record adds its lines",
    date: "date",
    no: "billNo",
    sum: ["net", "discount", "metres", "pieces"],
    page: (r) => `/sales/${r.id}`,
    list: async () => {
      const [rows, more] = await Promise.all([salesList(), getDb().then((db) => db.select({ id: S.sales.id, account: S.sales.account, createdBy: S.sales.createdBy, partner: S.sales.partner, remarks: S.sales.remarks }).from(S.sales))]);
      const by = new Map(more.map((m) => [m.id, m]));
      return rows.map((r) => ({ ...r, ...by.get(r.id) }));
    },
    get: async (id) => {
      const s = await getSaleFull(id);
      return s && { ...s, items: strip(s.items, ["photos", "saleId"]) };
    },
  },
  orders: {
    about: "Stitching and alteration orders (SO-…): status, delivery date, total, paid, balance. One record adds garments, tailors and payments",
    date: "date",
    no: "orderNo",
    sum: ["total", "paid", "balance", "pieces"],
    page: (r) => `/orders/${r.id}`,
    list: async () => strip(await ordersWithBalance(), ["itemTailors", "itemNames"]),
    get: async (id) => {
      const o = await getOrderFull(id);
      return o && { ...o, sale: o.sale && { billNo: o.sale.billNo, net: o.sale.net, items: strip(o.sale.items, ["photos", "saleId"]) } };
    },
  },
  bulk_orders: { about: "Bulk / institution orders (BO-…)", date: "date", no: "orderNo", sum: ["total", "paid", "balance", "pieces"], page: (r) => `/bulk/${r.id}`, list: bulkList, get: getBulkFull },
  corporate_orders: {
    about: "Corporate uniform orders (CO-…), billed to the company. One record adds each staff member and the payments",
    date: "date",
    no: "orderNo",
    sum: ["total", "received", "balance", "pieces"],
    page: (r) => `/corporate/${r.id}`,
    list: async () => (await corporateList()) ?? [],
    get: async (id) => {
      const o = await corporateOrder(id);
      return o ? { ...o, staff: strip(o.staff, ["candidates"]) } : null;
    },
  },
  embroidered_pieces: { about: "Embroidered logo pieces kept in stock", date: "date", list: async () => (await embroideryBatches()) ?? [] },
  web_orders: {
    about: "Stitching orders placed on the website suxus.shop (fabric-only website orders are in `sales`)",
    date: "createdAt",
    page: (r) => `/web-orders/${r.id}`,
    list: async () => ((await features()).webOrders ? webOrderList() : []),
    get: async (id) => {
      const o = (await features()).webOrders ? await webOrder(id) : null;
      return o && without(o, ["ip"]);
    },
  },
  customers: {
    about: "Customers: phone, place, number of orders, spent, due. One record adds orders, bills, people measured, measurements and messages sent",
    date: "firstVisit",
    no: "code",
    sum: ["spent", "due"],
    page: (r) => `/customers/${r.id}`,
    list: customerRows,
    get: async (id) => {
      const x = (await customerRows()).find((r) => r.id === id);
      if (!x) return null;
      const db = await getDb();
      const m = S.customerMessages;
      const [orders, bills, measurements, people, messages] = await Promise.all([
        ordersWithBalance(eq(S.orders.customerId, id)),
        db.select({ id: S.sales.id, billNo: S.sales.billNo, date: S.sales.date, net: S.sales.net, paymentMode: S.sales.paymentMode, cancelled: S.sales.cancelled }).from(S.sales).where(eq(S.sales.customerId, id)).orderBy(desc(S.sales.id)),
        measurementRows(id),
        features().then((f) => (f.wearers ? db.select({ id: S.wearers.id, name: S.wearers.name, relation: S.wearers.relation, school: S.wearers.school, note: S.wearers.note }).from(S.wearers).where(eq(S.wearers.customerId, id)) : [])),
        db.select({ sentAt: m.sentAt, template: m.templateName, text: m.text, sentBy: m.sentBy }).from(m).where(eq(m.customerId, id)).orderBy(desc(m.id)).limit(50),
      ]);
      return { ...x, orders: strip(orders, ["itemTailors", "itemNames"]), bills, people, measurements: strip(measurements, ["customer", "customerId", "phone"]), messages };
    },
  },
  measurements: { about: "Body / garment measurements in inches, per person and garment", date: "date", list: () => measurementRows() },
  contact_imports: {
    about: "Phone contacts uploaded for review (Customers → Import contacts)",
    list: async () => {
      const t = S.contactImports;
      return (await getDb()).select({ id: t.id, name: t.name, phone: t.phone, phone2: t.phone2, status: t.status, source: t.source, reviewedBy: t.reviewedBy }).from(t).orderBy(desc(t.id));
    },
  },
  payments_received: {
    about: "Money received on stitching and bulk orders (advances and later payments)",
    date: "date",
    sum: ["amount"],
    list: async () => {
      const p = S.payments;
      return (await getDb()).select({ id: p.id, date: p.date, kind: p.kind, orderNo: sql<string | null>`coalesce(${S.orders.orderNo}, ${S.bulkOrders.orderNo})`, customer: sql<string | null>`coalesce(${S.orders.customerName}, ${S.bulkOrders.institution})`, amount: p.amount, mode: p.mode, note: p.note, createdBy: p.createdBy, account: p.account }).from(p).leftJoin(S.orders, eq(S.orders.id, p.orderId)).leftJoin(S.bulkOrders, eq(S.bulkOrders.id, p.bulkOrderId)).orderBy(desc(p.date), desc(p.id));
    },
  },
  cash_book: { about: "Cash book: every amount in and out, with category and mode", date: "date", sum: ["amountIn", "amountOut"], page: () => "/cash-book", list: async () => strip((await cashBookRows()).reverse(), ["entryId", "createdAt", "updatedAt"]) },
  tailor_wages: {
    about: "Tailor piece-rate wages earned",
    date: "date",
    sum: ["amount", "paid", "qty"],
    page: () => "/wages",
    list: async () => {
      const w = S.tailorWages;
      return (await getDb()).select({ id: w.id, date: w.date, tailor: S.staff.name, orderNo: w.orderNo, item: w.item, qty: w.qty, rate: w.rate, amount: w.amount, paid: w.paid, remarks: w.remarks, account: w.account }).from(w).innerJoin(S.staff, eq(S.staff.id, w.tailorId)).orderBy(desc(w.date), desc(w.id));
    },
  },
  wage_payments: {
    about: "Wages paid out to tailors",
    date: "date",
    sum: ["amount"],
    page: () => "/wages",
    list: async () => {
      const w = S.wagePayments;
      return (await getDb()).select({ id: w.id, date: w.date, tailor: S.staff.name, amount: w.amount, mode: w.mode, note: w.note, createdBy: w.createdBy, account: w.account }).from(w).innerJoin(S.staff, eq(S.staff.id, w.tailorId)).orderBy(desc(w.date), desc(w.id));
    },
  },
  supplier_requests: {
    about: "Fabric asked from suppliers for a customer (PR-…) and its stage. This is not our stock",
    date: "createdAt",
    no: "reqNo",
    page: (r) => `/procurement/${r.id}`,
    list: async (c) => {
      const rows = (await features()).procurement ? await requestList({ stage: "all" }) : [];
      return can(c.role, "prices") ? rows : strip(rows, PROCUREMENT_PRICES);
    },
    get: async (id, c) => {
      const r = (await features()).procurement ? await requestFull(id) : null;
      if (!r) return null;
      if (can(c.role, "prices")) return without(r, ["swatch"]);
      return { ...without(r, ["swatch", "history", ...PROCUREMENT_PRICES]), responses: strip(r.responses, PROCUREMENT_PRICES) };
    },
  },
  purchase_orders: {
    about: "Purchase orders to suppliers for customer orders (PO-…)",
    date: "orderDate",
    no: "poNo",
    page: (r) => `/procurement/pos/${r.id}`,
    list: async (c) => {
      const rows = (await features()).procurement ? await poList({}) : [];
      return can(c.role, "prices") ? rows : strip(rows, PROCUREMENT_PRICES);
    },
    get: async (id, c) => {
      const p = (await features()).procurement ? await poFull(id) : null;
      if (!p || can(c.role, "prices")) return p;
      return { ...without(p, PROCUREMENT_PRICES), lines: strip(p.lines, PROCUREMENT_PRICES) };
    },
  },
  supplier_catalogue: {
    about: "Swatches in the suppliers' catalogues (not our stock)",
    perm: "prices",
    page: () => "/catalogue",
    list: async () => {
      if (!(await features()).catalogue) return [];
      const t = S.catalogueItems;
      const v = S.catalogueVersions;
      return (await getDb()).select({ id: t.id, recordId: t.recordId, identifier: t.printedIdentifier, collection: t.collectionName, supplier: v.supplierName, catalogue: v.sourcePdf, page: t.sourcePage, status: t.reviewStatus, note: t.reviewNote }).from(t).innerJoin(v, eq(v.id, t.versionId)).orderBy(asc(t.recordId));
    },
  },
  stitching_prices: {
    about: "What we charge for stitching, per garment and variant",
    perm: "prices",
    page: () => "/settings/stitching-prices",
    list: async () => {
      const t = S.stitchingPrices;
      return (await features()).prices ? (await getDb()).select({ id: t.id, garment: t.garment, variant: t.variant, customerRate: t.customerRate, bulkRate: t.bulkRate, active: t.active }).from(t).orderBy(asc(t.garment), asc(t.variant)) : [];
    },
  },
  tryon_enquiries: { about: "Customers who tapped \"I want this\" on a fabric try-on", perm: "prices", date: "createdAt", page: () => "/settings/tryon/enquiries", list: async () => ((await features()).tryonLeads ? strip(await tryonEnquiries(), ["hasImage"]) : []) },
  staff: {
    about: "Staff: role, phone, pay, joining date, access level",
    perm: "staff",
    no: "code",
    page: (r) => `/staff/${r.id}`,
    // named columns: the PIN hash and sign-in counters must never be read here
    list: async () => {
      const t = S.staff;
      return (await getDb()).select({ id: t.id, code: t.code, name: t.name, displayName: t.displayName, role: t.role, phone: t.phone, joinDate: t.joinDate, payType: t.payType, monthlySalary: t.monthlySalary, pieceRate: t.pieceRate, incentive: t.incentive, ownIncentivePct: t.ownIncentivePct, status: t.status, access: t.access, remarks: t.remarks }).from(t).orderBy(asc(t.code));
    },
  },
  incentive_payouts: {
    about: "Incentive recorded and paid, per person and period",
    perm: "staff",
    date: "fromDate",
    sum: ["incentive", "paid"],
    page: () => "/incentive",
    list: async () => {
      const t = S.incentivePayouts;
      return (await getDb()).select({ id: t.id, staff: S.staff.name, fromDate: t.fromDate, toDate: t.toDate, business: t.business, collected: t.collected, ratePct: t.ratePct, incentive: t.incentive, paid: t.paid, remarks: t.remarks }).from(t).innerJoin(S.staff, eq(S.staff.id, t.staffId)).orderBy(desc(t.fromDate));
    },
  },
  setup_expenses: { about: "Money spent on setting up the shop, and who paid", perm: "money", date: "date", sum: ["amount"], page: () => "/setup-expenses", list: async () => strip(await (await getDb()).select().from(S.setupExpenses).orderBy(desc(S.setupExpenses.date), desc(S.setupExpenses.id)), ["entryId", "createdAt", "updatedAt"]) },
  opening_stock: { about: "Assets and stock the partners brought in (value = qty × unitValue)", perm: "money", page: () => "/opening-stock", list: async () => strip(await (await getDb()).select().from(S.openingStock).orderBy(asc(S.openingStock.id)), ["createdAt", "updatedAt"]) },
  bank_accounts: { about: "Bank and cash accounts", perm: "money", page: () => "/finance/bank-accounts", list: async () => ((await features()).banking ? strip(await (await getDb()).select().from(S.bankAccounts).orderBy(asc(S.bankAccounts.id)), ["createdAt", "updatedAt"]) : []) },
  accounts: { about: "Chart of accounts with today's balances; `code` is what the ledger report asks for", perm: "money", no: "code", page: () => "/finance/chart-of-accounts", list: () => accountBalances(today()) },
  journal_entries: {
    about: "Every double-entry posting (debits and credits)",
    perm: "money",
    date: "date",
    page: () => "/finance/journal-entries",
    list: async (c) => {
      const { entries, names } = await journal(c.from ?? "2000-01-01", c.to ?? today());
      return entries.map((e) => ({ id: e.key, date: e.date, ref: e.ref, narration: e.narration, source: e.source, lines: e.lines.map((l) => ({ account: names[l.account] ?? l.account, debit: l.debit, credit: l.credit, note: l.note })) })).reverse();
    },
  },
} satisfies Record<string, Dataset>;

type Report = { about: string; perm?: Perm; run: (a: { from?: string; to?: string; account?: string }) => Promise<unknown> };
/** As the pages do: the asked period, else opening date → today, else this month. */
const period = async (a: { from?: string; to?: string }) => {
  const p = await periodWithOpening(a);
  return { from: a.from ?? p.from, to: a.to ?? (p.to < today() ? p.to : today()) };
};

export const REPORTS = {
  summary: { about: "Business summary for a period: income, expenses, surplus, cash, what is still to collect and to pay, stock value, capital", perm: "money", run: async (a) => { const p = await period(a); return summary(p.from, p.to); } },
  profit_and_loss: { about: "Profit & loss for a period", perm: "money", run: async (a) => { const p = await period(a); return profitAndLoss(p.from, p.to); } },
  balance_sheet: { about: "Balance sheet on a date (`to`)", perm: "money", run: (a) => balanceSheet(a.to ?? today()) },
  trial_balance: { about: "Trial balance on a date (`to`)", perm: "money", run: (a) => trialBalance(a.to ?? today()) },
  cash_flow: { about: "Cash flow for a period", perm: "money", run: async (a) => { const p = await period(a); return cashFlowReport({ date_from: p.from, date_to: p.to }); } },
  ledger: {
    about: "Ledger of one account for a period; needs `account` (a code from the accounts dataset)",
    perm: "money",
    run: async (a) => {
      if (!a.account) throw new ReadError("Give `account`: a code from list_records dataset accounts");
      if (!(await accountBalances(today())).some((x) => x.code === a.account)) throw new ReadError(`No account with code ${a.account}`);
      const p = await period(a);
      return ledger(a.account, p.from, p.to);
    },
  },
  receivables_ageing: { about: "Who owes us, by age of the bill, on a date (`to`)", perm: "money", run: (a) => ageing("ar", { as_of: a.to }) },
  payables_ageing: { about: "Whom we owe, by age of the bill, on a date (`to`)", perm: "money", run: (a) => ageing("ap", { as_of: a.to }) },
  capital: { about: "Each partner's capital, drawings and share (all time, or up to `to`)", perm: "money", run: (a) => capitalAccount(a.to) },
  other_accounts: { about: "Money that is not SUXUS's own: Krishnankutty (old business) and Sample entries", perm: "money", run: () => otherAccounts() },
  incentive: { about: "Incentive worked out per person for a period", perm: "staff", run: async (a) => { const p = await period(a); return { ...p, people: await incentiveFor(p.from, p.to) }; } },
  thread_stock: { about: "Thread cones: received, used, balance", run: () => threadStock() },
} satisfies Record<string, Report>;

/** A mistake in the question, told to the AI app in words (anything else is an internal error). */
export class ReadError extends Error {}

export type DatasetKey = keyof typeof DATASETS;
export type ReportKey = keyof typeof REPORTS;
const open = (role: Role, x: { about: string; perm?: Perm }) => !x.perm || can(role, x.perm);
export const datasetsFor = (role: Role) => (Object.keys(DATASETS) as DatasetKey[]).filter((k) => open(role, DATASETS[k]));
export const reportsFor = (role: Role) => (Object.keys(REPORTS) as ReportKey[]).filter((k) => open(role, REPORTS[k]));

/** The dataset, if this role may read it. Every read goes through here. */
function datasetOf(role: Role, k: string): Dataset {
  if (!datasetsFor(role).includes(k as DatasetKey)) throw new ReadError(`No dataset called ${k} for this user`);
  return DATASETS[k as DatasetKey];
}

const dayIST = (v: unknown) => {
  const s = v instanceof Date ? v.toISOString() : typeof v === "string" ? v : "";
  return s.length > 10 ? new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(s)) : s;
};
const isCancelled = (r: Row) => r.cancelled === true || String(r.status ?? "").toLowerCase() === "cancelled";
const isOther = (r: Row) => typeof r.account === "string" && r.account !== "suxus";
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Longest answer sent back (characters): a very large one would fill the AI's memory of the chat. */
const MAX_CHARS = 60_000;

export type ListArgs = { dataset: string; search?: string; from?: string; to?: string; status?: string; limit?: number; offset?: number };

export async function listRecords(role: Role, base: string, a: ListArgs) {
  const d = datasetOf(role, a.dataset);
  if ((a.from || a.to) && !d.date) throw new ReadError(`${a.dataset} has no date to filter on`);
  const words = (a.search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const status = a.status?.trim().toLowerCase();
  const rows = (await d.list({ role, from: a.from, to: a.to })).filter((r) => {
    if (d.date && (a.from || a.to)) {
      const day = dayIST(r[d.date]);
      if (!day || (a.from && day < a.from) || (a.to && day > a.to)) return false;
    }
    if (status && ![r.status, r.stage, r.payStatus].some((s) => String(s ?? "").toLowerCase() === status)) return false;
    if (!words.length) return true;
    // values only, never the column names
    const text = JSON.stringify(Object.values(r)).toLowerCase();
    return words.every((w) => text.includes(w));
  });
  const counted = rows.filter((r) => !isCancelled(r) && !(isOther(r) && a.dataset !== "accounts"));
  const sums = (d.sum ?? []).filter((k) => rows.some((r) => typeof r[k] === "number"));
  const offset = a.offset ?? 0;
  let page = rows.slice(offset, offset + (a.limit ?? 25)).map((r) => tidy({ ...r, ...link(d, r, base) }, base));
  while (page.length > 1 && JSON.stringify(page).length > MAX_CHARS) page = page.slice(0, Math.ceil(page.length / 2));
  const next = offset + page.length;
  return {
    dataset: a.dataset,
    matched: rows.length,
    returned: page.length,
    ...(next < rows.length ? { nextOffset: next } : {}),
    ...(sums.length ? { totals: { records: counted.length, ...Object.fromEntries(sums.map((k) => [k, r2(counted.reduce((s, r) => s + (Number(r[k]) || 0), 0))])), note: "over every match; cancelled and non-SUXUS entries left out" } } : {}),
    records: page,
  };
}

export async function getRecord(role: Role, base: string, dataset: string, id: string) {
  const d = datasetOf(role, dataset);
  const want = id.trim().toLowerCase();
  const byId = (r: Row) => String(r.id ?? "").toLowerCase() === want;
  const byNo = (r: Row) => !!d.no && String(r[d.no] ?? "").toLowerCase() === want;
  let row: Row | null | undefined;
  if (d.get && /^\d{1,9}$/.test(want)) row = await d.get(Number(want), { role });
  else {
    const all = await d.list({ role });
    row = all.find(byNo) ?? all.find(byId);
    if (row && d.get) row = await d.get(Number(row.id), { role });
  }
  if (!row) throw new ReadError(`Nothing in ${dataset} with the number ${id}`);
  // corporate orders keep their heading inside `order`
  const head = (row.order && typeof row.order === "object" && "id" in row.order && row.id === undefined ? row.order : row) as Row;
  return cut(tidy({ ...row, ...link(d, head, base) }, base) as Row);
}

export async function runReport(role: Role, name: string, a: { from?: string; to?: string; account?: string }) {
  if (!reportsFor(role).includes(name as ReportKey)) throw new ReadError(`No report called ${name} for this user`);
  return cut(tidy(await (REPORTS[name as ReportKey] as Report).run(a), "") as Row);
}

const link = (d: Dataset, r: Row, base: string) => (d.page ? { erpLink: base + d.page(r) } : {});

/** Empty values left out (shorter for the AI), dates as text, photo addresses made complete, links inside the ERP dropped. */
function tidy(v: unknown, base: string): unknown {
  if (v instanceof Date) return v.toISOString();
  if (Array.isArray(v)) return v.map((x) => tidy(x, base));
  if (v && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v)
        .filter(([k, x]) => x !== null && x !== undefined && x !== "" && k !== "href" && k !== "ml")
        .map(([k, x]) => [k, k === "photo" && typeof x === "string" && x.startsWith("/") ? base + x : tidy(x, base)]),
    );
  return v;
}

/** One very long record / report: its longest lists are shortened, and it says so. */
function cut<T extends object>(r: T): T {
  const out = Array.isArray(r) ? ({ rows: r } as unknown as Row) : ({ ...r } as Row);
  const left: Record<string, string> = {};
  while (JSON.stringify(out).length > MAX_CHARS) {
    const [k, list] = Object.entries(out).filter((e): e is [string, unknown[]] => Array.isArray(e[1]) && e[1].length > 5).sort((a, b) => JSON.stringify(b[1]).length - JSON.stringify(a[1]).length)[0] ?? [];
    if (!k || !list) break;
    left[k] ??= String(list.length);
    out[k] = list.slice(0, Math.ceil(list.length / 2));
  }
  if (Object.keys(left).length) out.shortened = Object.fromEntries(Object.entries(left).map(([k, n]) => [k, `first ${(out[k] as unknown[]).length} of ${n}`]));
  return out as T;
}

import "server-only";
import { cache } from "react";
import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { features } from "@/lib/db/features";
import { getSettings } from "@/lib/settings";
import { addDays, round2, today } from "@/lib/utils";
import { A, COMPUTED, GROUP_LABEL, SOURCE_LABEL, debitNormal, type Account, type AccountGroup, type AccountKind } from "./chart";
import { allEntries, balanceSheet, chartOfAccounts, firstBookDate, profitAndLoss, stockValuer, type JEntry } from "./ledger";

/*
 * The SUXUS books in the shapes the finance screens ported from MERCON expect (its REST API's JSON).
 * Everything here is read from the derived double-entry journal in ./ledger — nothing is stored twice.
 *
 * Ids: an account's id is its code; a journal entry's id is its key with ":" → "." (sale.12, journal.5);
 * an accounting period is a calendar month (2026-04); a party (customer / supplier) is its name.
 */

type Q = Record<string, string | number | boolean | null | undefined>;
export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code = "BAD_REQUEST",
  ) {
    super(message);
  }
}

export const TYPE: Record<AccountKind, "Asset" | "Liability" | "Equity" | "Revenue" | "Expense"> = {
  asset: "Asset",
  liability: "Liability",
  equity: "Equity",
  income: "Revenue",
  expense: "Expense",
};
export const KIND_OF: Record<string, AccountKind> = { Asset: "asset", Liability: "liability", Equity: "equity", Revenue: "income", Expense: "expense" };

/** Header (non-postable) accounts: one per report group. Codes sort just before their children. */
const HEADERS: { kind: AccountKind; group: AccountGroup; code: string; name: string }[] = [
  { kind: "asset", group: "current", code: "10", name: "Current assets" },
  { kind: "asset", group: "fixed", code: "15", name: "Fixed assets" },
  { kind: "liability", group: "current", code: "20", name: "Current liabilities" },
  { kind: "equity", group: "capital", code: "30", name: "Capital account" },
  { kind: "income", group: "sales", code: "40", name: "Sales & services" },
  { kind: "income", group: "other", code: "49", name: "Other income" },
  { kind: "expense", group: "direct", code: "50", name: "Cost of sales (direct)" },
  { kind: "expense", group: "indirect", code: "60", name: "Indirect expenses" },
];
export const headerId = (kind: AccountKind, group: AccountGroup) => `H-${kind}-${group}`;
const headerOf = (a: Account) => HEADERS.find((h) => h.kind === a.kind && h.group === a.group)!;

export const entryId = (key: string) => key.replace(":", ".");
export const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
export const str = (v: unknown) => (v == null || v === "" ? null : String(v));
export const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);
const iso = (d: string) => `${d}T00:00:00.000Z`;
const EPOCH = "2000-01-01T00:00:00.000Z";

const CASH_RE = /cash|bank|upi|wallet|petty/i;
type BankRow = typeof schema.bankAccounts.$inferSelect;
/** Bank / cash details (Finance → Bank accounts), by ledger account code. Loaded per request by loadBanks(). */
let BANKS = new Map<string, BankRow>();
let CLEARED = new Map<string, string>(); // "<entry key>|<code>" → reconciliation id
type RecRow = typeof schema.bankReconciliations.$inferSelect;
let RECS: RecRow[] = [];
export const loadBanks = cache(async () => {
  const f = await features();
  if (!f.banking) {
    BANKS = new Map();
    CLEARED = new Map();
    RECS = [];
    return;
  }
  const db = await getDb();
  BANKS = new Map((await db.select().from(schema.bankAccounts)).map((b) => [b.accountCode, b]));
  RECS = await db.select().from(schema.bankReconciliations).orderBy(asc(schema.bankReconciliations.statementDate), asc(schema.bankReconciliations.id));
  CLEARED = new Map();
  for (const r of RECS) for (const k of r.cleared ?? []) CLEARED.set(k, String(r.id));
});
function isCashAccount(a: Account) {
  return a.code === A.cash || a.code === A.bank || BANKS.has(a.code) || (a.kind === "asset" && a.group === "current" && !a.system && CASH_RE.test(a.name));
}
function cashFlowCategory(a: Account): "Operating" | "Investing" | "Financing" | null {
  if (a.kind === "income" || a.kind === "expense" || isCashAccount(a) || COMPUTED.has(a.code)) return null;
  if (a.kind === "asset" && a.group === "fixed" && a.code !== A.depreciationReserve) return "Investing";
  if (a.kind === "equity") return "Financing";
  if (a.kind === "liability" && /loan|borrow/i.test(a.name)) return "Financing";
  return "Operating";
}

type Totals = { debit: number; credit: number; count: number };
function sums(entries: JEntry[], from: string | null, to: string | null) {
  const m = new Map<string, Totals>();
  for (const e of entries) {
    if ((to && e.date > to) || (from && e.date < from)) continue;
    for (const l of e.lines) {
      const t = m.get(l.account) ?? { debit: 0, credit: 0, count: 0 };
      t.debit += l.debit;
      t.credit += l.credit;
      t.count++;
      m.set(l.account, t);
    }
  }
  for (const t of m.values()) {
    t.debit = round2(t.debit);
    t.credit = round2(t.credit);
  }
  return m;
}

async function chartFor(entries: JEntry[]) {
  const codes = new Set<string>();
  for (const e of entries) for (const l of e.lines) codes.add(l.account);
  const chart = await chartOfAccounts(codes);
  return { chart, byCode: new Map(chart.map((a) => [a.code, a])) };
}

function accountRef(a: Account) {
  const h = headerOf(a);
  return {
    account_id: a.code,
    account_code: a.code,
    name: a.name,
    parent_id: headerId(h.kind, h.group),
    parent_code: h.code,
    parent_name: h.name,
  };
}

/* ───────────── Accounts ───────────── */

export async function listAccounts(q: Q) {
  await loadBanks();
  const entries = await allEntries();
  const { chart } = await chartFor(entries);
  const all = sums(entries, null, null);
  const valueStock = await stockValuer();
  const bs = await balanceSheet(today());
  const created = iso(await firstBookDate());
  const type = str(q.type);
  const search = str(q.search)?.toLowerCase();
  const withInactive = q.include_inactive === true || q.include_inactive === "true";

  const leaves = chart
    .filter((a) => withInactive || a.active !== false)
    .map((a) => {
      const t = all.get(a.code) ?? { debit: 0, credit: 0, count: 0 };
      const h = headerOf(a);
      const balance =
        a.code === A.stock ? valueStock(today()) : a.code === A.profitLoss ? bs.profit : round2(debitNormal(a.kind) ? t.debit - t.credit : t.credit - t.debit);
      return {
        id: a.code,
        account_code: a.code,
        name: a.name,
        account_type: TYPE[a.kind],
        cash_flow_category: cashFlowCategory(a),
        parentId: headerId(h.kind, h.group),
        parent: { id: headerId(h.kind, h.group), account_code: h.code, name: h.name },
        description: [a.ml, COMPUTED.has(a.code) ? "Worked out by the books — not posted to" : null, a.system ? "Built-in" : null].filter(Boolean).join(" · ") || null,
        is_postable: !COMPUTED.has(a.code),
        system: a.system,
        current_balance: balance,
        total_debit: t.debit,
        total_credit: t.credit,
        createdAt: created,
        updatedAt: created,
        isActive: a.active !== false,
      };
    });
  const headers = HEADERS.map((h) => {
    const kids = leaves.filter((l) => l.parentId === headerId(h.kind, h.group));
    return {
      id: headerId(h.kind, h.group),
      account_code: h.code,
      name: h.name,
      account_type: TYPE[h.kind],
      cash_flow_category: null,
      parentId: null,
      parent: null,
      description: GROUP_LABEL[h.group],
      is_postable: false,
      system: true,
      current_balance: round2(kids.reduce((s, k) => s + k.current_balance, 0)),
      total_debit: round2(kids.reduce((s, k) => s + k.total_debit, 0)),
      total_credit: round2(kids.reduce((s, k) => s + k.total_credit, 0)),
      children: kids.map((k) => ({ id: k.id, account_code: k.account_code, name: k.name, is_postable: k.is_postable, account_type: k.account_type })),
      createdAt: created,
      updatedAt: created,
      isActive: true,
    };
  });
  let list = [...headers, ...leaves] as Record<string, unknown>[];
  if (type && type !== "all") list = list.filter((a) => a.account_type === type);
  if (search) list = list.filter((a) => `${a.account_code} ${a.name} ${a.description ?? ""}`.toLowerCase().includes(search));
  list.sort((a, b) => String(a.account_code).localeCompare(String(b.account_code), undefined, { numeric: false }));
  if (q.tree === true || q.tree === "true") return list.filter((a) => !a.parentId);
  return list;
}

export async function findAccount(id: string) {
  const list = await listAccounts({ include_inactive: true });
  const a = list.find((x) => x.id === id);
  if (!a) throw new ApiError(404, "Account not found", "NOT_FOUND");
  return a;
}

/* ───────────── Accounting periods (calendar months) ───────────── */

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function lastDay(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
}
function period(ym: string) {
  const [y, m] = ym.split("-").map(Number);
  return {
    id: ym,
    name: `${MONTHS[m - 1]} ${y}`,
    start_date: iso(`${ym}-01`),
    end_date: iso(lastDay(ym)),
    status: "Open" as const,
    createdAt: iso(`${ym}-01`),
    updatedAt: iso(`${ym}-01`),
  };
}
export async function listPeriods() {
  const first = (await firstBookDate()).slice(0, 7);
  const last = addDays(today(), 31).slice(0, 7);
  const out = [];
  let ym = first;
  while (ym <= last) {
    out.push(period(ym));
    const [y, m] = ym.split("-").map(Number);
    ym = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  }
  return out.reverse();
}

/* ───────────── Journal entries ───────────── */

type Manual = { id: number; entryNo: string; date: string; narration: string; status: string; voucherType: string; reference: string | null; createdBy: string | null; postedBy: string | null; postedAt: Date | null; voidReason: string | null; createdAt: Date; updatedAt: Date };

async function manualEntries() {
  const f = await features();
  if (!f.accounting) return { rows: [] as Manual[], lines: new Map<number, { accountCode: string; debit: number; credit: number; note: string | null; id: number }[]>() };
  const db = await getDb();
  const J = schema.journalEntries;
  const rows = (await db
    .select({
      id: J.id,
      entryNo: J.entryNo,
      date: J.date,
      narration: J.narration,
      createdBy: J.createdBy,
      createdAt: J.createdAt,
      updatedAt: J.updatedAt,
      ...(f.journalStatus ? { status: J.status, postedBy: J.postedBy, postedAt: J.postedAt, voidReason: J.voidReason } : {}),
      ...(f.banking ? { voucherType: J.voucherType, reference: J.reference } : {}),
    })
    .from(J)) as Partial<Manual>[];
  const lines = new Map<number, { accountCode: string; debit: number; credit: number; note: string | null; id: number }[]>();
  for (const l of await db.select().from(schema.journalLines).orderBy(asc(schema.journalLines.id))) {
    const list = lines.get(l.entryId) ?? [];
    list.push({ id: l.id, accountCode: l.accountCode, debit: Number(l.debit), credit: Number(l.credit), note: l.note });
    lines.set(l.entryId, list);
  }
  return {
    rows: rows.map((r) => ({ status: "Posted", postedBy: null, postedAt: null, voidReason: null, voucherType: "JV", reference: null, ...r }) as Manual),
    lines,
  };
}

/** Every entry: the posted books plus manual drafts and voided vouchers. */
async function everyEntry() {
  const books = await allEntries();
  const { rows, lines } = await manualEntries();
  const manualById = new Map(rows.map((r) => [r.id, r]));
  const out: { e: JEntry; m?: Manual }[] = books.map((e) => ({ e, m: e.manualId ? manualById.get(e.manualId) : undefined }));
  for (const m of rows) {
    if (m.status === "Posted") continue;
    out.push({
      m,
      e: {
        key: `journal:${m.id}`,
        date: m.date,
        ref: m.entryNo,
        narration: m.narration,
        source: "journal",
        href: null,
        manualId: m.id,
        lines: (lines.get(m.id) ?? []).map((l) => ({ account: l.accountCode, debit: l.debit, credit: l.credit, note: l.note })),
      },
    });
  }
  return out;
}

// A contra voucher is a manual journal numbered CT-####; without its row at hand the number tells.
const sourceType = (e: JEntry, m?: Manual) =>
  e.source !== "journal" ? e.source : (m ? m.voucherType === "Contra" : /^CT-/.test(e.ref)) ? "Contra" : "Manual";

function shapeEntry(x: { e: JEntry; m?: Manual }, byCode: Map<string, Account>, full = false) {
  const { e, m } = x;
  const id = entryId(e.key);
  const at = m ? m.createdAt.toISOString() : iso(e.date);
  return {
    id,
    ref_id: e.ref,
    entry_date: iso(e.date),
    memo: e.narration,
    status: (m?.status ?? "Posted") as "Draft" | "Posted" | "Voided",
    periodId: e.date.slice(0, 7),
    period: period(e.date.slice(0, 7)),
    source_type: sourceType(e, m),
    source_id: e.href,
    source_label: m?.voucherType === "Contra" ? "Contra" : SOURCE_LABEL[e.source],
    reference: m?.reference ?? null,
    void_reason: m?.voidReason ?? null,
    lines: e.lines.map((l, i) => {
      const a = byCode.get(l.account);
      return {
        id: `${id}-${i}`,
        journalEntryId: id,
        accountId: l.account,
        account: a
          ? full
            ? { id: a.code, account_code: a.code, name: a.name, account_type: TYPE[a.kind], is_postable: !COMPUTED.has(a.code), isActive: true }
            : { id: a.code, account_code: a.code, name: a.name, account_type: TYPE[a.kind] }
          : { id: l.account, account_code: l.account, name: l.account, account_type: "Asset" },
        debit: l.debit,
        credit: l.credit,
        currency: "INR",
        description: l.note ?? l.party ?? null,
        reconciled: CLEARED.has(`${e.key}|${l.account}`),
        reconciliation_id: CLEARED.get(`${e.key}|${l.account}`) ?? null,
        createdAt: at,
      };
    }),
    created_by: m?.createdBy ?? "SUXUS",
    posted_by: m ? (m.status === "Posted" ? (m.postedBy ?? m.createdBy) : null) : "SUXUS",
    posted_at: m ? (m.postedAt?.toISOString() ?? (m.status === "Posted" ? at : null)) : at,
    createdAt: at,
    updatedAt: m ? m.updatedAt.toISOString() : at,
  };
}

export async function listJournal(q: Q) {
  await loadBanks();
  const all = await everyEntry();
  const { byCode } = await chartFor(all.map((x) => x.e));
  const status = str(q.status);
  const source = str(q.source_type);
  const account = str(q.account_id);
  const pid = str(q.period_id);
  const from = day(q.date_from);
  const to = day(q.date_to);
  const search = str(q.search)?.toLowerCase();
  let list = all.filter(({ e, m }) => {
    const st = m?.status ?? "Posted";
    if (status && status !== "all" && st !== status) return false;
    if (source && source !== "all" && sourceType(e, m) !== source) return false;
    if (account && account !== "all" && !e.lines.some((l) => l.account === account)) return false;
    if (pid && pid !== "all" && e.date.slice(0, 7) !== pid) return false;
    if (from && e.date < from) return false;
    if (to && e.date > to) return false;
    if (search && !`${e.ref} ${e.narration} ${e.lines.map((l) => `${l.note ?? ""} ${l.party ?? ""}`).join(" ")}`.toLowerCase().includes(search)) return false;
    return true;
  });
  list = list.sort((a, b) => b.e.date.localeCompare(a.e.date) || b.e.key.localeCompare(a.e.key, undefined, { numeric: true }));
  const page = Math.max(1, Number(q.page) || 1);
  const per = Math.max(1, Number(q.per_page) || 50);
  return {
    data: list.slice((page - 1) * per, page * per).map((x) => shapeEntry(x, byCode)),
    pagination: { page, per_page: per, total: list.length, total_pages: Math.ceil(list.length / per) },
  };
}

export async function getEntry(id: string) {
  await loadBanks();
  const all = await everyEntry();
  const x = all.find((y) => entryId(y.e.key) === id);
  if (!x) throw new ApiError(404, "Journal entry not found", "NOT_FOUND");
  const { byCode } = await chartFor([x.e]);
  return shapeEntry(x, byCode, true);
}

export async function entryActivity(id: string) {
  const m = /^journal\.(\d+)$/.exec(id);
  if (!m) {
    const e = await getEntry(id);
    return [{ id: `${id}-made`, action: "CREATE", entityType: "JournalEntry", entityId: id, createdAt: e.createdAt, user: { id: "system", username: "SUXUS" }, metadata: { note: `Made from the ${e.source_label.toLowerCase()} — change it there` } }];
  }
  const db = await getDb();
  const rows = await db.select().from(schema.auditLog).where(eq(schema.auditLog.entityId, m[1]));
  return rows
    .filter((r) => r.entity === "journal_entry")
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .map((r) => ({
      id: String(r.id),
      action: (r.summary?.startsWith("Posted") ? "POST" : r.summary?.startsWith("Voided") ? "VOID" : r.action).toUpperCase(),
      entityType: "JournalEntry",
      entityId: id,
      createdAt: r.at.toISOString(),
      user: { id: String(r.staffId ?? ""), username: r.staffName ?? "" },
      metadata: { summary: r.summary },
    }));
}

/* ───────────── Reports ───────────── */

export async function trialBalanceReport(q: Q) {
  const entries = await allEntries();
  const pid = str(q.period_id);
  const to = pid && /^\d{4}-\d{2}$/.test(pid) ? lastDay(pid) : (day(q.as_of) ?? today());
  const s = sums(entries, null, to);
  const { chart } = await chartFor(entries);
  const items = chart
    .filter((a) => s.has(a.code))
    .map((a) => {
      const t = s.get(a.code)!;
      return { account_id: a.code, account_code: a.code, name: a.name, account_type: TYPE[a.kind], debit: t.debit, credit: t.credit, balance: round2(debitNormal(a.kind) ? t.debit - t.credit : t.credit - t.debit) };
    });
  const total_debit = round2(items.reduce((x, i) => x + i.debit, 0));
  const total_credit = round2(items.reduce((x, i) => x + i.credit, 0));
  return { period_id: pid ?? undefined, period_name: pid ? period(pid).name : undefined, items, total_debit, total_credit, is_balanced: total_debit === total_credit };
}

export async function profitLossReport(q: Q) {
  const from = day(q.date_from) ?? (await firstBookDate());
  const to = day(q.date_to) ?? today();
  const pl = await profitAndLoss(from, to);
  const line = (l: { account: Account; amount: number }) => ({ ...accountRef(l.account), kind: l.account.group, amount: l.amount });
  const direct = HEADERS.find((h) => h.group === "direct")!;
  const stockLine = (code: string, name: string, amount: number, kind: string) => ({
    account_id: code,
    account_code: code,
    name,
    parent_id: headerId("expense", "direct"),
    parent_code: direct.code,
    parent_name: direct.name,
    kind,
    amount,
  });
  const revenues = [...pl.sales, ...pl.otherIncome].map(line);
  const expenses = [
    ...(pl.openingStock ? [stockLine(`${A.stock}-O`, "Opening stock of fabric", pl.openingStock, "opening_stock")] : []),
    ...pl.direct.map(line),
    ...(pl.closingStock ? [stockLine(`${A.stock}-C`, "Less: closing stock of fabric", -pl.closingStock, "closing_stock")] : []),
    ...pl.indirect.map(line),
  ];
  const total_revenue = round2(revenues.reduce((s, l) => s + l.amount, 0));
  const total_expense = round2(expenses.reduce((s, l) => s + l.amount, 0));
  return { date_from: from, date_to: to, revenues, expenses, total_revenue, total_expense, net_profit: round2(total_revenue - total_expense), gross_profit: pl.grossProfit };
}

export async function balanceSheetReport(q: Q) {
  await loadBanks();
  const to = day(q.as_of) ?? today();
  const bs = await balanceSheet(to);
  const line = (l: { account: Account; amount: number }) => ({ ...accountRef(l.account), is_bank_or_cash: isCashAccount(l.account), kind: l.account.group, amount: l.amount });
  const assets = [...bs.fixed, ...bs.current].map(line);
  const liabilities = bs.liabilities.map(line);
  const cap = HEADERS.find((h) => h.group === "capital")!;
  const capRef = { parent_id: headerId("equity", "capital"), parent_code: cap.code, parent_name: cap.name };
  const equity = [
    ...bs.capital.flatMap((p) => [
      ...(p.introduced ? [{ account_id: `CAP:${p.partner}`, account_code: `CAP:${p.partner}`, name: `${p.partner} — capital`, ...capRef, kind: "capital", amount: p.introduced }] : []),
      ...(p.drawings ? [{ account_id: `DRW:${p.partner}`, account_code: `DRW:${p.partner}`, name: `${p.partner} — drawings`, ...capRef, kind: "drawings", amount: -p.drawings }] : []),
    ]),
    ...bs.otherCapital.map(line),
    { account_id: A.profitLoss, account_code: A.profitLoss, name: "Profit to date", ...capRef, kind: "current_year_earnings", amount: bs.profit },
  ];
  return {
    as_of: to,
    using_snapshot: false,
    assets,
    liabilities,
    equity,
    total_assets: bs.totals.assets,
    total_liabilities: bs.totals.liabilities,
    total_equity: bs.totals.capital,
    is_balanced: Math.abs(bs.difference) < 0.005,
  };
}

export async function cashFlowReport(q: Q) {
  await loadBanks();
  const entries = await allEntries();
  const from = day(q.date_from) ?? (await firstBookDate());
  const to = day(q.date_to) ?? today();
  const { chart, byCode } = await chartFor(entries);
  const period_ = sums(entries, from, to);
  const before = sums(entries, null, addDays(from, -1));
  const pl = await profitAndLoss(from, to);
  const buckets: Record<"Operating" | "Investing" | "Financing", { account_id: string; account_code: string; name: string; amount: number }[]> = { Operating: [], Investing: [], Financing: [] };
  for (const a of chart) {
    const cat = cashFlowCategory(a);
    const t = period_.get(a.code);
    if (!cat || !t) continue;
    const amount = round2(t.credit - t.debit);
    if (amount) buckets[cat].push({ account_id: a.code, account_code: a.code, name: a.name, amount });
  }
  // Periodic stock: the profit includes the change in fabric stock, which is not cash
  const stockChange = round2(pl.closingStock - pl.openingStock);
  if (stockChange) buckets.Operating.unshift({ account_id: A.stock, account_code: A.stock, name: stockChange > 0 ? "Increase in fabric stock" : "Decrease in fabric stock", amount: -stockChange });
  const total = (l: { amount: number }[]) => round2(l.reduce((s, x) => s + x.amount, 0));
  const cashCodes = chart.filter(isCashAccount).map((a) => a.code);
  const bal = (m: Map<string, Totals>) => round2(cashCodes.reduce((s, c) => s + (m.get(c)?.debit ?? 0) - (m.get(c)?.credit ?? 0), 0));
  const opening_cash = bal(before);
  const net = round2(pl.netProfit + total(buckets.Operating) + total(buckets.Investing) + total(buckets.Financing));
  void byCode;
  return {
    date_from: from,
    date_to: to,
    net_income: pl.netProfit,
    operating: { net_income: pl.netProfit, adjustments: buckets.Operating, total: round2(pl.netProfit + total(buckets.Operating)) },
    investing: { items: buckets.Investing, total: total(buckets.Investing) },
    financing: { items: buckets.Financing, total: total(buckets.Financing) },
    net_change_in_cash: net,
    opening_cash,
    closing_cash: round2(opening_cash + net),
  };
}

export async function generalLedger(q: Q) {
  const code = str(q.account_id);
  const entries = await allEntries();
  const { byCode } = await chartFor(entries);
  const from = day(q.date_from);
  const to = day(q.date_to) ?? today();
  const page = Math.max(1, Number(q.page) || 1);
  const per = Math.max(1, Number(q.per_page) || 100);
  if (!code) return { account: null, opening_balance: 0, page_opening_balance: 0, page_opening_signed_balance: 0, lines: [], closing_balance: 0, total_debit: 0, total_credit: 0, count: 0, pagination: { page, per_page: per, total: 0, total_pages: 0 } };
  const a = byCode.get(code) ?? (await chartOfAccounts([code])).find((x) => x.code === code);
  if (!a) throw new ApiError(404, "Account not found", "NOT_FOUND");
  const dn = debitNormal(a.kind);
  const sources = str(q.source_type)?.split(",").map((s) => s.trim()).filter(Boolean) ?? null;
  const side = str(q.side)?.toLowerCase();
  const min = num(q.min_amount);
  const max = num(q.max_amount);
  const search = str(q.search)?.toLowerCase();

  let opening = 0;
  type Row = { e: JEntry; i: number; debit: number; credit: number; note: string | null };
  const rows: Row[] = [];
  for (const e of entries) {
    if (e.date > to) break;
    e.lines.forEach((l, i) => {
      if (l.account !== code) return;
      if (from && e.date < from) {
        opening += l.debit - l.credit;
        return;
      }
      rows.push({ e, i, debit: l.debit, credit: l.credit, note: l.note ?? l.party ?? null });
    });
  }
  const filtered = rows.filter((r) => {
    const st = sourceType(r.e);
    if (sources?.length && !sources.includes(st)) return false;
    if (side === "debit" && r.debit <= 0) return false;
    if (side === "credit" && r.credit <= 0) return false;
    const amt = r.debit > 0 ? r.debit : r.credit;
    if (min != null && amt < min) return false;
    if (max != null && amt > max) return false;
    if (search && !`${r.e.ref} ${r.e.narration} ${r.note ?? ""}`.toLowerCase().includes(search)) return false;
    return true;
  });
  const total_debit = round2(filtered.reduce((s, r) => s + r.debit, 0));
  const total_credit = round2(filtered.reduce((s, r) => s + r.credit, 0));
  const start = (page - 1) * per;
  let pageOpening = opening;
  for (let k = 0; k < start && k < filtered.length; k++) pageOpening += filtered[k].debit - filtered[k].credit;
  let net = pageOpening;
  const lines = filtered.slice(start, start + per).map((r) => {
    net = round2(net + r.debit - r.credit);
    const id = entryId(r.e.key);
    let opp = r.e.lines.filter((l, k) => k !== r.i && (r.debit > 0 ? l.credit > 0 : l.debit > 0));
    if (!opp.length) opp = r.e.lines.filter((_, k) => k !== r.i);
    return {
      line_id: `${id}-${r.i}`,
      journal_entry_id: id,
      journal_entry_status: "Posted" as const,
      reversal_of_id: null,
      reversed_by_id: null,
      entry_date: iso(r.e.date),
      ref_id: r.e.ref,
      memo: r.e.narration,
      description: r.note,
      source_type: sourceType(r.e),
      source_id: r.e.href,
      debit: r.debit,
      credit: r.credit,
      running_balance: dn ? net : -net,
      signed_balance: Math.abs(net),
      balance_side: (net >= 0 ? "Dr" : "Cr") as "Dr" | "Cr",
      contra: opp.map((l) => ({ account_id: l.account, account_code: l.account, name: byCode.get(l.account)?.name ?? l.account, amount: l.credit > 0 ? l.credit : l.debit })),
    };
  });
  opening = round2(opening);
  pageOpening = round2(pageOpening);
  const closing = round2(opening + total_debit - total_credit);
  const h = headerOf(a);
  return {
    account: { id: a.code, account_code: a.code, name: a.name, account_type: TYPE[a.kind], parent_id: headerId(h.kind, h.group), parent_code: h.code, parent_name: h.name },
    opening_balance: dn ? opening : -opening,
    opening_balance_side: opening >= 0 ? "Dr" : "Cr",
    page_opening_balance: dn ? pageOpening : -pageOpening,
    page_opening_signed_balance: pageOpening,
    lines,
    closing_balance: dn ? closing : -closing,
    closing_balance_side: closing >= 0 ? "Dr" : "Cr",
    total_debit,
    total_credit,
    count: filtered.length,
    pagination: { page, per_page: per, total: filtered.length, total_pages: Math.ceil(filtered.length / per) || (filtered.length ? 1 : 0) },
  };
}

const withSide = (net: number) => ({ signed: Math.abs(round2(net)), side: (net >= 0 ? "Dr" : "Cr") as "Dr" | "Cr", net: round2(net) });

export async function generalLedgerSummary(q: Q) {
  const entries = await allEntries();
  const { chart } = await chartFor(entries);
  const from = day(q.date_from);
  const to = day(q.date_to) ?? today();
  const prior = from ? sums(entries, null, addDays(from, -1)) : new Map<string, Totals>();
  const inPeriod = sums(entries, from, to);
  const includeZero = q.include_zero === true || q.include_zero === "true";
  let td = 0;
  let tc = 0;
  const items = chart
    .filter((a) => !COMPUTED.has(a.code))
    .map((a) => {
      const p = prior.get(a.code) ?? { debit: 0, credit: 0, count: 0 };
      const t = inPeriod.get(a.code) ?? { debit: 0, credit: 0, count: 0 };
      td += t.debit;
      tc += t.credit;
      const open = p.debit - p.credit;
      const h = headerOf(a);
      return {
        account_id: a.code,
        code: a.code,
        name: a.name,
        type: TYPE[a.kind],
        parent_id: headerId(h.kind, h.group),
        parent_code: h.code,
        parent_name: h.name,
        opening: withSide(open),
        period_debit: t.debit,
        period_credit: t.credit,
        closing: withSide(open + t.debit - t.credit),
        line_count: t.count,
      };
    })
    .filter((i) => includeZero || i.opening.net || i.period_debit || i.period_credit || i.closing.net);
  return { items, total_debit: round2(td), total_credit: round2(tc), is_balanced: Math.abs(td - tc) < 0.005 };
}

export async function generalLedgerMonthly(q: Q) {
  const code = str(q.account_id);
  if (!code) throw new ApiError(400, "Choose an account");
  const entries = await allEntries();
  const from = day(q.date_from) ?? (await firstBookDate());
  const to = day(q.date_to) ?? today();
  let net = 0;
  const months = new Map<string, { debit: number; credit: number; count: number }>();
  let ym = from.slice(0, 7);
  while (ym <= to.slice(0, 7)) {
    months.set(ym, { debit: 0, credit: 0, count: 0 });
    const [y, m] = ym.split("-").map(Number);
    ym = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
  }
  for (const e of entries) {
    if (e.date > to) break;
    for (const l of e.lines) {
      if (l.account !== code) continue;
      if (e.date < from) net += l.debit - l.credit;
      else {
        const mm = months.get(e.date.slice(0, 7))!;
        mm.debit += l.debit;
        mm.credit += l.credit;
        mm.count++;
      }
    }
  }
  let td = 0;
  let tc = 0;
  const items = [...months].map(([month, mm]) => {
    net += mm.debit - mm.credit;
    td += mm.debit;
    tc += mm.credit;
    return { month, debit: round2(mm.debit), credit: round2(mm.credit), closing: withSide(net), count: mm.count };
  });
  return { account_id: code, items, total_debit: round2(td), total_credit: round2(tc) };
}

/* ───────────── Ageing (receivables / payables, oldest bills paid first) ───────────── */

type Doc = { id: string; ref: string; date: string; amount: number; href: string | null };
const BUCKETS = ["current", "1-30", "31-60", "61-90", "90+"] as const;
const bucketOf = (days: number) => (days <= 0 ? "current" : days <= 30 ? "1-30" : days <= 60 ? "31-60" : days <= 90 ? "61-90" : "90+");
const FIELD = { current: "current", "1-30": "days_1_30", "31-60": "days_31_60", "61-90": "days_61_90", "90+": "days_90_plus" } as const;

async function openDocs(side: "ar" | "ap", asOf: string) {
  const entries = await allEntries();
  const accounts = new Set<string>(side === "ar" ? [A.debtorsCustomers, A.debtorsInstitutions] : [A.creditors]);
  const parties = new Map<string, { docs: Doc[]; settled: number }>();
  const unknown = side === "ar" ? "Customers (not named)" : "Suppliers (not named)";
  for (const e of entries) {
    if (e.date > asOf) break;
    for (const l of e.lines) {
      if (!accounts.has(l.account)) continue;
      const name = l.party || unknown;
      const p = parties.get(name) ?? { docs: [], settled: 0 };
      const up = side === "ar" ? l.debit - l.credit : l.credit - l.debit;
      if (up > 0) p.docs.push({ id: entryId(e.key), ref: e.ref, date: e.date, amount: up, href: e.href });
      else p.settled += -up;
      parties.set(name, p);
    }
  }
  // Settle the oldest bills first
  const out = new Map<string, { docs: (Doc & { balance: number })[]; credit: number }>();
  for (const [name, p] of parties) {
    let left = p.settled;
    const docs = p.docs
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => {
        const used = Math.min(left, d.amount);
        left -= used;
        return { ...d, balance: round2(d.amount - used) };
      })
      .filter((d) => d.balance > 0.004);
    out.set(name, { docs, credit: round2(left) });
  }
  return out;
}

function daysBetween(a: string, b: string) {
  return Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);
}

export async function ageing(side: "ar" | "ap", q: Q) {
  const asOf = day(q.as_of) ?? today();
  const only = str(side === "ar" ? q.customer_id : q.provider_id);
  const withDocs = q.include_documents !== false && q.include_documents !== "false";
  const open = await openDocs(side, asOf);
  type Row = Record<string, unknown> & { current: number; days_1_30: number; days_31_60: number; days_61_90: number; days_90_plus: number; total: number };
  const rows: Row[] = [];
  const counts = { current: 0, days_1_30: 0, days_31_60: 0, days_61_90: 0, days_90_plus: 0, total: 0 };
  for (const [name, p] of open) {
    if (only && only !== name) continue;
    const row = { party_id: name, party_name: name, party: { type: side === "ar" ? "customer" : "payee", id: name, name, phone: null, email: null }, current: 0, days_1_30: 0, days_31_60: 0, days_61_90: 0, days_90_plus: 0, total: 0 } as Record<string, unknown> & {
      current: number;
      days_1_30: number;
      days_31_60: number;
      days_61_90: number;
      days_90_plus: number;
      total: number;
    };
    const details = p.docs.map((d) => {
      const days = daysBetween(d.date, asOf);
      const b = bucketOf(days);
      row[FIELD[b]] = round2((row[FIELD[b]] as number) + d.balance);
      counts[FIELD[b]]++;
      counts.total++;
      return { id: d.id, ref_id: d.ref, bill_date: iso(d.date), due_date: null, days_overdue: Math.max(0, days), balance: d.balance, bucket: b, href: d.href };
    });
    if (p.credit) row.current = round2(row.current - p.credit); // paid in advance
    row.total = round2(row.current + row.days_1_30 + row.days_31_60 + row.days_61_90 + row.days_90_plus);
    if (!row.total && !details.length) continue;
    if (withDocs) row[side === "ar" ? "invoices" : "bills"] = details;
    rows.push(row);
  }
  rows.sort((a, b) => b.total - a.total);
  const sum = (k: "current" | "days_1_30" | "days_31_60" | "days_61_90" | "days_90_plus" | "total") => round2(rows.reduce((s, r) => s + r[k], 0));
  const grand = { party_id: "total", party_name: "Total", current: sum("current"), days_1_30: sum("days_1_30"), days_31_60: sum("days_31_60"), days_61_90: sum("days_61_90"), days_90_plus: sum("days_90_plus"), total: sum("total") };
  void BUCKETS;
  return {
    as_of: iso(asOf),
    as_of_date: asOf,
    basis: "bill",
    summary: { total_current: grand.current, total_1_30: grand.days_1_30, total_31_60: grand.days_31_60, total_61_90: grand.days_61_90, total_90_plus: grand.days_90_plus, total_outstanding: grand.total },
    grand_total: grand,
    bucket_counts: counts,
    rows,
  };
}

export async function customerStatement(q: Q) {
  const name = str(q.customer_id);
  if (!name) throw new ApiError(400, "Choose a customer");
  const from = day(q.date_from);
  const to = day(q.date_to) ?? today();
  const entries = await allEntries();
  const ar = new Set<string>([A.debtorsCustomers, A.debtorsInstitutions]);
  let opening = 0;
  let running = 0;
  const lines: { date: string; type: string; ref: string; description: string; debit: number; credit: number; running_balance: number; document_id: string }[] = [];
  for (const e of entries) {
    if (e.date > to) break;
    for (const l of e.lines) {
      if (!ar.has(l.account) || (l.party || "Customers (not named)") !== name) continue;
      if (from && e.date < from) {
        opening += l.debit - l.credit;
        continue;
      }
      if (!lines.length) running = opening;
      running = round2(running + l.debit - l.credit);
      lines.push({
        date: iso(e.date),
        type: l.debit > 0 ? "Invoice" : "Payment",
        ref: e.ref,
        description: e.narration,
        debit: l.debit,
        credit: l.credit,
        running_balance: running,
        document_id: entryId(e.key),
      });
    }
  }
  opening = round2(opening);
  const age = await ageing("ar", { as_of: to, customer_id: name, include_documents: false });
  const g = age.rows[0] as { current: number; days_1_30: number; days_31_60: number; days_61_90: number; days_90_plus: number; total: number } | undefined;
  const total_debit = round2(lines.reduce((s, l) => s + l.debit, 0));
  const total_credit = round2(lines.reduce((s, l) => s + l.credit, 0));
  return {
    customer: { id: name, name, phone: null, payment_terms: null },
    date_from: from,
    date_to: to,
    opening_balance: opening,
    lines,
    total_debit,
    total_credit,
    closing_balance: round2(opening + total_debit - total_credit),
    ageing: g ? { current: g.current, days_1_30: g.days_1_30, days_31_60: g.days_31_60, days_61_90: g.days_61_90, days_90_plus: g.days_90_plus, total: g.total } : { current: 0, days_1_30: 0, days_31_60: 0, days_61_90: 0, days_90_plus: 0, total: 0 },
    unapplied_advances: 0,
    unapplied_credits: 0,
  };
}

/* Cash and bank: see ./banking.ts */

export async function publicSettings() {
  const { shop } = await getSettings();
  return {
    appName: `${shop.name} ERP`,
    companyLegalName: [shop.name, shop.tagline].filter(Boolean).join(" "),
    vatNumber: shop.gstin || null,
    crNumber: null,
    logoUrl: null,
    primaryColor: null,
    themeColors: null,
    timezone: "Asia/Kolkata",
    defaultCountryCode: "IN",
    defaultCountryDialCode: "+91",
    baseCurrency: "INR",
    maintenanceMode: false,
    maintenanceBanner: null,
    address: [shop.address1, shop.address2].filter(Boolean).join(", "),
    phone: shop.phone,
  };
}

export const bankMap = () => BANKS;
export const clearedMap = () => CLEARED;
export const reconciliations = () => RECS;
export { isCashAccount, everyEntry, shapeEntry, chartFor, iso, sums, sourceType };
export type { BankRow, RecRow, Manual };

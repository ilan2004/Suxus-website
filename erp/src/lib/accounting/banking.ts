import "server-only";
import { addDays, round2, today } from "@/lib/utils";
import { A, debitNormal, type Account } from "./chart";
import { allEntries, firstBookDate, type JEntry } from "./ledger";
import { ApiError, TYPE, bankMap, chartFor, clearedMap, day, entryId, everyEntry, isCashAccount, iso, loadBanks, num, reconciliations, sourceType, str, type BankRow, type Manual } from "./mercon";

/*
 * Bank accounts, contra entries (money moved between cash and bank) and bank reconciliation, in the shapes of
 * MERCON's /bank-accounts and /reconciliations API. A bank account is a cash-type ledger account (1000 Cash in hand,
 * 1010 Bank / UPI, or one the owner adds); its id is the account code. Its details (bank, A/c no, IFSC, UPI,
 * opening balance) live in bank_accounts.
 */

type Q = Record<string, string | number | boolean | null | undefined>;

const isCashTill = (a: Account, b?: BankRow) => (b ? b.isCash : a.code === A.cash || /cash|petty|till|drawer/i.test(a.name));

async function cashAccounts() {
  await loadBanks();
  const entries = await allEntries();
  const { chart } = await chartFor(entries);
  return { entries, chart, accounts: chart.filter(isCashAccount) };
}

type Line = { e: JEntry; i: number; debit: number; credit: number; note: string | null; key: string };
function linesOf(entries: JEntry[], code: string): Line[] {
  const out: Line[] = [];
  for (const e of entries)
    e.lines.forEach((l, i) => {
      if (l.account === code) out.push({ e, i, debit: l.debit, credit: l.credit, note: l.note ?? l.party ?? null, key: `${e.key}|${code}` });
    });
  return out;
}

function shapeBank(a: Account, entries: JEntry[], created: string) {
  const b = bankMap().get(a.code);
  const cleared = clearedMap();
  const lines = linesOf(entries, a.code);
  const t = today();
  const monthStart = `${t.slice(0, 7)}-01`;
  let bal = 0;
  let mIn = 0;
  let mOut = 0;
  let unrec = 0;
  const daily = new Map<string, number>();
  for (const l of lines) {
    bal = round2(bal + l.debit - l.credit);
    if (l.e.date >= monthStart) {
      mIn += l.debit;
      mOut += l.credit;
    }
    if (!cleared.has(l.key)) unrec++;
    daily.set(l.e.date, bal);
  }
  // A point for each of the last 30 days, carrying the balance forward
  const series: { date: string; balance: number }[] = [];
  let running = 0;
  const sorted = [...daily];
  let k = 0;
  for (let d = addDays(t, -29); d <= t; d = addDays(d, 1)) {
    while (k < sorted.length && sorted[k][0] <= d) running = sorted[k++][1];
    series.push({ date: d, balance: running });
  }
  const recs = reconciliations().filter((r) => r.accountCode === a.code);
  const last = recs[recs.length - 1];
  return {
    id: a.code,
    accountId: a.code,
    account: { id: a.code, account_code: a.code, name: a.name, account_type: TYPE[a.kind], is_postable: true, isActive: a.active !== false },
    bank_name: b?.bankName ?? (a.code === A.cash ? null : a.code === A.bank ? null : a.name),
    account_number: b?.accountNumber ?? null,
    iban: b?.ifsc ?? null,
    swift_code: b?.upi ?? null,
    is_cash: isCashTill(a, b),
    opening_balance: b ? Number(b.openingBalance) : 0,
    opening_date: b?.openingDate ? iso(b.openingDate) : null,
    currency: "INR",
    ledger_balance: bal,
    book_balance: bal,
    month_in: round2(mIn),
    month_out: round2(mOut),
    last_reconciled_at: last ? iso(last.statementDate) : null,
    last_reconciled_balance: last ? Number(last.statementBalance) : null,
    unreconciled_count: unrec,
    balance_series: series,
    configured: Boolean(b),
    isActive: b ? b.active : a.active !== false,
    deletedAt: null,
    createdAt: b?.createdAt.toISOString() ?? created,
    updatedAt: b?.updatedAt.toISOString() ?? created,
  };
}

export async function bankAccountList() {
  const { entries, accounts } = await cashAccounts();
  const created = iso(await firstBookDate());
  return accounts.map((a) => shapeBank(a, entries, created));
}

export async function bankAccountOne(id: string) {
  const { entries, accounts } = await cashAccounts();
  const a = accounts.find((x) => x.code === id);
  if (!a) throw new ApiError(404, "Bank account not found", "NOT_FOUND");
  const one = shapeBank(a, entries, iso(await firstBookDate()));
  const recs = reconciliations()
    .filter((r) => r.accountCode === id)
    .reverse()
    .map(shapeRec);
  return { ...one, reconciliations: recs };
}

export async function bankTransactions(id: string, q: Q) {
  const { entries, accounts } = await cashAccounts();
  const a = accounts.find((x) => x.code === id);
  if (!a) throw new ApiError(404, "Bank account not found", "NOT_FOUND");
  const cleared = clearedMap();
  const from = day(q.date_from);
  const to = day(q.date_to);
  const dir = str(q.direction);
  const rec = q.reconciled == null || q.reconciled === "" ? null : q.reconciled === true || q.reconciled === "true";
  const search = str(q.search)?.toLowerCase();
  const page = Math.max(1, Number(q.page) || 1);
  const per = Math.max(1, Number(q.per_page) || 50);
  let opening = 0;
  let running = 0;
  const rows = [];
  for (const l of linesOf(entries, id)) {
    if (from && l.e.date < from) {
      opening = round2(opening + l.debit - l.credit);
      running = opening;
      continue;
    }
    if (to && l.e.date > to) break;
    running = round2(running + l.debit - l.credit);
    rows.push({
      line_id: `${entryId(l.e.key)}-${l.i}`,
      date: iso(l.e.date),
      journal_entry: { id: entryId(l.e.key), ref_id: l.e.ref, source_type: sourceType(l.e), source_id: l.e.href, memo: l.e.narration, status: "Posted" },
      description: l.note,
      money_in: l.debit,
      money_out: l.credit,
      running_balance: running,
      reconciled: cleared.has(l.key),
      reconciliation_id: cleared.get(l.key) ?? null,
    });
  }
  const closing = running;
  const filtered = rows
    .filter((r) => (dir === "in" ? r.money_in > 0 : dir === "out" ? r.money_out > 0 : true))
    .filter((r) => (rec == null ? true : r.reconciled === rec))
    .filter((r) => !search || `${r.journal_entry.ref_id} ${r.journal_entry.memo} ${r.description ?? ""}`.toLowerCase().includes(search))
    .reverse(); // newest first
  return {
    opening_balance: opening,
    closing_balance: closing,
    rows: filtered.slice((page - 1) * per, page * per),
    pagination: { page, per_page: per, total: filtered.length, total_pages: Math.ceil(filtered.length / per) || 1 },
  };
}

export async function bankBalanceHistory(id: string, q: Q) {
  const { entries } = await cashAccounts();
  const days = Math.min(730, Math.max(7, Number(q.days) || 30));
  const t = today();
  const start = addDays(t, -(days - 1));
  let bal = 0;
  const perDay = new Map<string, { in: number; out: number }>();
  for (const l of linesOf(entries, id)) {
    if (l.e.date < start) bal += l.debit - l.credit;
    else if (l.e.date <= t) {
      const d = perDay.get(l.e.date) ?? { in: 0, out: 0 };
      d.in += l.debit;
      d.out += l.credit;
      perDay.set(l.e.date, d);
    }
  }
  const out = [];
  for (let d = start; d <= t; d = addDays(d, 1)) {
    const m = perDay.get(d);
    if (m) bal += m.in - m.out;
    out.push({ date: d, balance: round2(bal), money_in: round2(m?.in ?? 0), money_out: round2(m?.out ?? 0) });
  }
  return out;
}

/* ───────────── Contra entries ───────────── */

export async function contraList(q: Q) {
  const { chart } = await cashAccounts();
  const byCode = new Map(chart.map((a) => [a.code, a]));
  const cash = new Set(chart.filter(isCashAccount).map((a) => a.code));
  const all = await everyEntry();
  const side = (code: string) => {
    const a = byCode.get(code)!;
    const b = bankMap().get(code);
    return { account_id: code, bank_account_id: code, name: b?.bankName && code !== A.cash ? `${a.name}` : a.name, code, is_cash: isCashTill(a, b) };
  };
  type Row = ReturnType<typeof shape>;
  const shape = (e: JEntry, m: Manual | undefined) => {
    const ins = e.lines.filter((l) => cash.has(l.account) && l.debit > 0);
    const outs = e.lines.filter((l) => cash.has(l.account) && l.credit > 0);
    const to = ins[0];
    const from = outs.find((l) => l.account !== to?.account);
    if (!to || !from) return null;
    const f = side(from.account);
    const tt = side(to.account);
    const charges = round2(e.lines.filter((l) => byCode.get(l.account)?.kind === "expense").reduce((s, l) => s + l.debit, 0));
    const type = f.is_cash && !tt.is_cash ? "deposit" : !f.is_cash && tt.is_cash ? "withdrawal" : f.is_cash ? "cash_to_cash" : "bank_to_bank";
    return {
      id: entryId(e.key),
      ref_id: e.ref,
      entry_date: iso(e.date),
      memo: e.narration,
      reference: m?.reference ?? null,
      status: (m?.status === "Voided" ? "Voided" : "Posted") as "Posted" | "Voided",
      voided_by: null,
      from: f,
      to: tt,
      amount: to.debit,
      charges,
      type: type as "deposit" | "withdrawal" | "bank_to_bank" | "cash_to_cash",
    };
  };
  const status = str(q.status) ?? "posted";
  const type = str(q.type);
  const bank = str(q.bank_account_id);
  const from = day(q.date_from);
  const to = day(q.date_to);
  const search = str(q.search)?.toLowerCase();
  const rows: NonNullable<Row>[] = [];
  for (const { e, m } of all) {
    if (m?.status === "Draft") continue;
    const r = shape(e, m);
    if (!r) continue;
    if (status !== "all" && r.status.toLowerCase() !== status) continue;
    if (type && type !== "all" && r.type !== type) continue;
    if (bank && r.from.code !== bank && r.to.code !== bank) continue;
    if (from && e.date < from) continue;
    if (to && e.date > to) continue;
    if (search && !`${r.ref_id} ${r.memo} ${r.reference ?? ""} ${r.from.name} ${r.to.name}`.toLowerCase().includes(search)) continue;
    rows.push(r);
  }
  rows.sort((a, b) => b.entry_date.localeCompare(a.entry_date) || b.id.localeCompare(a.id, undefined, { numeric: true }));
  const summary = { deposit: { count: 0, amount: 0 }, withdrawal: { count: 0, amount: 0 }, bank_to_bank: { count: 0, amount: 0 }, cash_to_cash: { count: 0, amount: 0 }, charges: 0 };
  for (const r of rows)
    if (r.status === "Posted") {
      summary[r.type].count++;
      summary[r.type].amount = round2(summary[r.type].amount + r.amount);
      summary.charges = round2(summary.charges + r.charges);
    }
  const page = Math.max(1, Number(q.page) || 1);
  const per = Math.max(1, Number(q.per_page) || 50);
  return { data: rows.slice((page - 1) * per, page * per), summary, meta: { total: rows.length, page, per_page: per, truncated: false } };
}

/* ───────────── Reconciliations ───────────── */

export function shapeRec(r: ReturnType<typeof reconciliations>[number]) {
  return {
    id: String(r.id),
    bankAccountId: r.accountCode,
    statement_date: iso(r.statementDate),
    statement_closing_balance: Number(r.statementBalance),
    status: r.status as "Draft" | "Completed",
    _count: { lines: (r.cleared ?? []).length },
    reconciled_by: r.createdBy,
    reconciled_at: r.createdAt.toISOString(),
    createdAt: r.createdAt.toISOString(),
  };
}

export async function reconciliationList(q: Q) {
  await loadBanks();
  const acc = str(q.bankAccountId);
  return reconciliations()
    .filter((r) => !acc || r.accountCode === acc)
    .reverse()
    .map(shapeRec);
}

export async function reconciliationOne(id: string) {
  await loadBanks();
  const r = reconciliations().find((x) => String(x.id) === id);
  if (!r) throw new ApiError(404, "Reconciliation not found", "NOT_FOUND");
  const entries = await allEntries();
  const keys = new Set(r.cleared ?? []);
  const lines: Record<string, unknown>[] = [];
  for (const e of entries)
    e.lines.forEach((l, i) => {
      if (keys.has(`${e.key}|${l.account}`))
        lines.push({ id: `${entryId(e.key)}-${i}`, journalEntryId: entryId(e.key), journalEntry: { id: entryId(e.key), ref_id: e.ref, entry_date: iso(e.date), memo: e.narration }, accountId: l.account, debit: l.debit, credit: l.credit, currency: "INR", description: l.note ?? null, createdAt: iso(e.date) });
    });
  return { ...shapeRec(r), lines };
}

/** "sale.12-0" → "sale:12|1010": the line ids the reconciliation screen sends, as stored keys. */
export async function lineKeys(account: string, lineIds: string[], upTo: string) {
  const entries = await allEntries();
  const byId = new Map(entries.map((e) => [entryId(e.key), e]));
  const keys = new Set<string>();
  let total = 0;
  for (const id of lineIds) {
    const m = /^(.*)-(\d+)$/.exec(id);
    const e = m ? byId.get(m[1]) : undefined;
    const l = e?.lines[Number(m?.[2])];
    if (!e || !l || l.account !== account) throw new ApiError(400, `Line ${id} is not on this account any more — reload and try again`);
    if (e.date > upTo) throw new ApiError(400, `${e.ref} is dated after the statement date`);
    const k = `${e.key}|${account}`;
    if (!keys.has(k)) total += l.debit - l.credit;
    keys.add(k);
  }
  return { keys: [...keys], total: round2(total) };
}

void num;
void debitNormal;

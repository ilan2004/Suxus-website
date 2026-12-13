"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { features } from "@/lib/db/features";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { nextNumber, pad } from "@/lib/numbering";
import { round2 } from "@/lib/utils";
import { COMPUTED, GROUPS_FOR, SYSTEM_ACCOUNTS, type AccountGroup } from "@/lib/accounting/chart";
import { chartOfAccounts } from "@/lib/accounting/ledger";
import {
  ApiError,
  KIND_OF,
  ageing,
  balanceSheetReport,
  cashFlowReport,
  customerStatement,
  entryActivity,
  findAccount,
  generalLedger,
  generalLedgerMonthly,
  generalLedgerSummary,
  getEntry,
  listAccounts,
  listJournal,
  listPeriods,
  loadBanks,
  profitLossReport,
  publicSettings,
  trialBalanceReport,
} from "@/lib/accounting/mercon";
import { saveAccount } from "./accounting";
import { A } from "@/lib/accounting/chart";
import { bankAccountList, bankAccountOne, bankBalanceHistory, bankTransactions, contraList, lineKeys, reconciliationList, reconciliationOne } from "@/lib/accounting/banking";

/*
 * One door for the finance screens ported from MERCON: they call `api.get('/finance/reports/…')` etc. as they did
 * against MERCON's REST API, and src/finance/lib/api.ts sends each call here. Owner only (permission "money").
 */

type Params = Record<string, string | number | boolean | null | undefined> | null;
type Body = Record<string, unknown> | null;
export type FinanceApiResult = { ok: true; body: unknown } | { ok: false; status: number; code: string; message: string };

const NOT_HERE = "This is not part of the SUXUS books yet.";

function revalidateBooks() {
  for (const p of ["/finance", "/accounts", "/accounts/journal", "/accounts/ledger", "/accounts/trial-balance", "/accounts/profit-loss", "/accounts/balance-sheet"]) revalidatePath(p);
}

export async function financeApi(method: string, url: string, params: Params, body: Body): Promise<FinanceApiResult> {
  try {
    const user = await requireUser({ can: "money" });
    const q = params ?? {};
    const [path] = url.split("?");
    const seg = path.replace(/^\/+|\/+$/g, "").split("/").map(decodeURIComponent);
    const M = method.toUpperCase();
    const data = (d: unknown, extra?: Record<string, unknown>) => ({ ok: true as const, body: { success: true, data: d, ...extra } });
    /** Mutations: the entry's fields on the envelope too, so both `res.data.id` and `res.id` work. */
    const entryBody = (d: Record<string, unknown>) => ({ ok: true as const, body: { success: true, data: d, ...d } });

    // ── Reports ──
    if (seg[0] === "finance" && seg[1] === "reports" && M === "GET") {
      const r = seg.slice(2).join("/");
      if (r === "trial-balance") return data(await trialBalanceReport(q));
      if (r === "profit-and-loss") return data(await profitLossReport(q));
      if (r === "balance-sheet") return data(await balanceSheetReport(q));
      if (r === "cash-flow") return data(await cashFlowReport(q));
      if (r === "ar-ageing") return data(await ageing("ar", q));
      if (r === "ap-ageing") return data(await ageing("ap", q));
      if (r === "customer-statement") return data(await customerStatement(q));
      if (r === "general-ledger") return data(await generalLedger(q));
      if (r === "general-ledger/summary") return data(await generalLedgerSummary(q));
      if (r === "general-ledger/monthly") return data(await generalLedgerMonthly(q));
    }

    // ── Accounts ──
    if (seg[0] === "accounts") {
      const id = seg[1];
      if (M === "GET" && !id) {
        const list = await listAccounts(q);
        return data(list, { total: list.length });
      }
      if (M === "GET") return data(await findAccount(id));
      if (M === "POST" && !id) return entryBody(await upsertAccount(null, body ?? {}));
      if ((M === "PATCH" || M === "PUT") && id) return entryBody(await upsertAccount(id, body ?? {}));
      if (M === "DELETE" && id) {
        await upsertAccount(id, { isActive: false });
        return data(null, { message: "Account made inactive" });
      }
    }

    // ── Accounting periods: calendar months, always open ──
    if (seg[0] === "accounting-periods" && M === "GET" && !seg[1]) {
      const status = q.status ? String(q.status) : null;
      return data((await listPeriods()).filter((p) => !status || status === "all" || p.status === status));
    }

    // ── Journal entries ──
    if (seg[0] === "journal-entries") {
      const id = seg[1];
      const action = seg[2];
      if (M === "GET" && !id) {
        const r = await listJournal(q);
        return { ok: true, body: { success: true, ...r } };
      }
      if (M === "GET" && action === "activity") return data(await entryActivity(id));
      if (M === "GET" && id) return data(await getEntry(id));
      if (M === "POST" && !id) return entryBody(await saveDraft(user, null, body ?? {}));
      if ((M === "PATCH" || M === "PUT") && id && !action) return entryBody(await saveDraft(user, id, body ?? {}));
      if (M === "POST" && action === "post") return entryBody(await postEntry(user, id));
      if (M === "POST" && action === "void") return entryBody(await voidEntry(user, id, String(body?.memo ?? "")));
      if (M === "DELETE" && id) {
        await deleteDraft(user, id);
        return data(null, { message: "Draft deleted" });
      }
    }

    // ── Bank accounts, contra entries ──
    if (seg[0] === "bank-accounts") {
      const id = seg[1];
      if (M === "GET" && !id) return data(await bankAccountList());
      if (M === "GET" && id === "transfers") {
        const r = await contraList(q);
        return { ok: true, body: { success: true, ...r } };
      }
      if (M === "GET" && seg[2] === "transactions") return data(await bankTransactions(id, q));
      if (M === "GET" && seg[2] === "balance-history") return data(await bankBalanceHistory(id, q));
      if (M === "GET" && id) return data(await bankAccountOne(id));
      if (M === "POST" && id === "transfer") return entryBody(await transfer(user, body ?? {}));
      if (M === "POST" && !id) return entryBody(await saveBank(user, null, body ?? {}));
      if ((M === "PUT" || M === "PATCH") && id) return entryBody(await saveBank(user, id, body ?? {}));
    }
    // ── Reconciliation ──
    if (seg[0] === "reconciliations") {
      if (M === "GET" && !seg[1]) return data(await reconciliationList(q));
      if (M === "GET") return data(await reconciliationOne(seg[1]));
      if (M === "POST" && !seg[1]) return entryBody(await reconcile(user, body ?? {}));
    }
    if (seg[0] === "advances" && M === "GET" && !seg[1]) return data([]);
    if (seg[0] === "settings" && seg[1] === "public") return data(await publicSettings());
    if (seg[0] === "settings" && !seg[1] && M === "GET") return data(await publicSettings());

    throw new ApiError(501, NOT_HERE, "NOT_IMPLEMENTED");
  } catch (e) {
    if (e instanceof ApiError) return { ok: false, status: e.status, code: e.code, message: e.message };
    // redirect() / notFound() from requireUser must reach Next
    if (e && typeof e === "object" && "digest" in e) throw e;
    console.error("financeApi", method, url, e);
    return { ok: false, status: 500, code: "SERVER_ERROR", message: e instanceof Error ? e.message : "Something went wrong" };
  }
}

/* ───────────── Accounts ───────────── */

async function upsertAccount(id: string | null, b: Record<string, unknown>) {
  if (id && (SYSTEM_ACCOUNTS.some((a) => a.code === id) || id.includes(":") || id.startsWith("H-"))) throw new ApiError(400, "Built-in accounts cannot be changed — add your own account instead");
  const current = id ? (await chartOfAccounts()).find((a) => a.code === id) : null;
  if (id && !current) throw new ApiError(404, "Account not found", "NOT_FOUND");
  const kind = b.account_type ? KIND_OF[String(b.account_type)] : current?.kind;
  if (!kind) throw new ApiError(400, "Choose the account type");
  // The group comes from the parent header (H-kind-group); otherwise keep it or take the first for the kind
  const parent = typeof b.parentId === "string" ? /^H-[a-z]+-([a-z]+)$/.exec(b.parentId)?.[1] : null;
  let group = (parent ?? current?.group ?? GROUPS_FOR[kind][0]) as AccountGroup;
  if (!GROUPS_FOR[kind].includes(group)) group = GROUPS_FOR[kind][kind === "expense" ? 1 : 0];
  const r = await saveAccount({
    existing: id,
    code: id ? null : ((b.account_code as string) ?? null),
    name: String(b.name ?? current?.name ?? ""),
    kind,
    group,
    active: b.isActive == null ? (current?.active ?? true) : Boolean(b.isActive),
  });
  if (!r.ok) throw new ApiError(400, r.error);
  revalidateBooks();
  return findAccount(r.data.code);
}

/* ───────────── Journal vouchers: draft → posted → voided ───────────── */

type User = Awaited<ReturnType<typeof requireUser>>;
const manualId = (id: string) => {
  const m = /^journal\.(\d+)$/.exec(id);
  if (!m) throw new ApiError(400, "This entry is made from a bill, order or cash-book row — change it there.");
  return Number(m[1]);
};

async function needStatus() {
  const f = await features();
  if (!f.accounting) throw new ApiError(400, "The accounts tables are not in the database yet — run the database migration (0044_accounting_banking) first.");
  if (!f.journalStatus) throw new ApiError(400, "Draft journal entries need the database migration 0044_accounting_banking.");
}

async function cleanLines(raw: unknown, mustBalance: boolean) {
  if (!Array.isArray(raw)) throw new ApiError(400, "Add the journal lines");
  const lines = raw
    .map((l: Record<string, unknown>) => ({
      account: String(l.accountId ?? ""),
      debit: round2(Number(l.debit) || 0),
      credit: round2(Number(l.credit) || 0),
      note: l.description ? String(l.description).trim() || null : null,
    }))
    .filter((l) => l.account && (l.debit || l.credit));
  if (lines.length < 2) throw new ApiError(400, "A journal entry needs at least two lines with an amount");
  if (lines.some((l) => l.debit < 0 || l.credit < 0)) throw new ApiError(400, "Amounts cannot be negative");
  if (lines.some((l) => l.debit && l.credit)) throw new ApiError(400, "A line is either a debit or a credit, not both");
  const valid = new Set((await chartOfAccounts()).filter((a) => a.active !== false).map((a) => a.code));
  const bad = lines.find((l) => !valid.has(l.account) || COMPUTED.has(l.account));
  if (bad) throw new ApiError(400, COMPUTED.has(bad.account) ? "Closing stock and the profit & loss account are worked out — they cannot be posted to" : `Unknown account ${bad.account}`);
  if (mustBalance) {
    const dr = round2(lines.reduce((s, l) => s + l.debit, 0));
    const cr = round2(lines.reduce((s, l) => s + l.credit, 0));
    if (dr !== cr) throw new ApiError(400, `Debit ₹${dr} and credit ₹${cr} must be equal (difference ₹${round2(dr - cr)})`, "UNBALANCED");
  }
  return lines;
}

async function saveDraft(user: User, id: string | null, b: Record<string, unknown>) {
  await needStatus();
  const date = String(b.entry_date ?? "").slice(0, 10);
  const narration = String(b.memo ?? "").trim();
  const db = await getDb();
  const J = schema.journalEntries;
  let existing: { id: number; status: string; date: string; narration: string } | undefined;
  if (id) {
    [existing] = await db.select({ id: J.id, status: J.status, date: J.date, narration: J.narration }).from(J).where(eq(J.id, manualId(id)));
    if (!existing) throw new ApiError(404, "Journal entry not found", "NOT_FOUND");
    if (existing.status !== "Draft") throw new ApiError(400, "Only a draft can be edited — void it and make a new entry");
  }
  const day = date || existing?.date;
  if (!day || !/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new ApiError(400, "Enter a valid date");
  const memo = narration || existing?.narration || "";
  if (!memo) throw new ApiError(400, "Write what this entry is for (memo)");
  const lines = b.lines === undefined && existing ? null : await cleanLines(b.lines, false);

  const saved = await db.transaction(async (tx) => {
    let row: { id: number; entryNo: string };
    if (existing) {
      [row] = await tx.update(J).set({ date: day, narration: memo, updatedBy: user.name }).where(eq(J.id, existing.id)).returning({ id: J.id, entryNo: J.entryNo });
      if (lines) await tx.delete(schema.journalLines).where(eq(schema.journalLines.entryId, existing.id));
    } else {
      const entryNo = `JV-${pad(await nextNumber(tx, "JV"))}`;
      [row] = await tx.insert(J).values({ entryNo, date: day, narration: memo, status: "Draft", createdBy: user.name }).returning({ id: J.id, entryNo: J.entryNo });
    }
    if (lines) await tx.insert(schema.journalLines).values(lines.map((l) => ({ entryId: row.id, accountCode: l.account, debit: l.debit, credit: l.credit, note: l.note })));
    await audit(tx, user, existing ? "update" : "create", "journal_entry", row.id, `${existing ? "Draft updated" : "Draft"} ${row.entryNo} · ${memo}`);
    return row;
  });
  revalidateBooks();
  return getEntry(`journal.${saved.id}`);
}

async function postEntry(user: User, id: string) {
  await needStatus();
  const n = manualId(id);
  const db = await getDb();
  const J = schema.journalEntries;
  const [row] = await db.select({ status: J.status, entryNo: J.entryNo }).from(J).where(eq(J.id, n));
  if (!row) throw new ApiError(404, "Journal entry not found", "NOT_FOUND");
  if (row.status !== "Draft") throw new ApiError(400, `${row.entryNo} is already ${row.status.toLowerCase()}`);
  const lines = await db.select().from(schema.journalLines).where(eq(schema.journalLines.entryId, n));
  await cleanLines(
    lines.map((l) => ({ accountId: l.accountCode, debit: l.debit, credit: l.credit, description: l.note })),
    true,
  );
  await db.update(J).set({ status: "Posted", postedBy: user.name, postedAt: new Date(), updatedBy: user.name }).where(eq(J.id, n));
  await audit(db, user, "update", "journal_entry", n, `Posted ${row.entryNo}`);
  revalidateBooks();
  return getEntry(id);
}

async function voidEntry(user: User, id: string, reason: string) {
  await needStatus();
  const n = manualId(id);
  const db = await getDb();
  const J = schema.journalEntries;
  const [row] = await db.select({ status: J.status, entryNo: J.entryNo }).from(J).where(eq(J.id, n));
  if (!row) throw new ApiError(404, "Journal entry not found", "NOT_FOUND");
  if (row.status !== "Posted") throw new ApiError(400, row.status === "Draft" ? "A draft is deleted, not voided" : `${row.entryNo} is already voided`);
  await db.update(J).set({ status: "Voided", voidReason: reason.trim() || null, updatedBy: user.name }).where(eq(J.id, n));
  await audit(db, user, "update", "journal_entry", n, `Voided ${row.entryNo}${reason.trim() ? ` · ${reason.trim()}` : ""}`);
  revalidateBooks();
  return getEntry(id);
}

async function deleteDraft(user: User, id: string) {
  const n = manualId(id);
  const f = await features();
  const db = await getDb();
  const J = schema.journalEntries;
  if (f.journalStatus) {
    const [row] = await db.select({ status: J.status }).from(J).where(eq(J.id, n));
    if (!row) throw new ApiError(404, "Journal entry not found", "NOT_FOUND");
    if (row.status !== "Draft") throw new ApiError(400, "Only a draft can be deleted — void a posted entry");
  }
  const [gone] = await db.delete(J).where(eq(J.id, n)).returning({ entryNo: J.entryNo, narration: J.narration });
  if (!gone) throw new ApiError(404, "Journal entry not found", "NOT_FOUND");
  await audit(db, user, "delete", "journal_entry", n, `${gone.entryNo} · ${gone.narration}`);
  revalidateBooks();
}

/* ───────────── Bank accounts, contra, reconciliation (migration 0044) ───────────── */

async function needBanking() {
  if (!(await features()).banking) throw new ApiError(400, "Bank accounts need the database migration 0044_accounting_banking.");
}

async function saveBank(user: User, id: string | null, b: Record<string, unknown>) {
  await needBanking();
  const code = id ?? String(b.accountId ?? "");
  const acct = (await chartOfAccounts()).find((a) => a.code === code);
  if (!acct) throw new ApiError(400, "Choose the ledger account this bank account is kept in");
  if (acct.kind !== "asset" || COMPUTED.has(code)) throw new ApiError(400, "A bank or cash account must be an asset account");
  const db = await getDb();
  const B = schema.bankAccounts;
  const [existing] = await db.select({ id: B.id }).from(B).where(eq(B.accountCode, code));
  if (!id && existing && code !== A.cash && code !== A.bank) throw new ApiError(400, `${acct.name} already has a bank account`);
  const t = (v: unknown) => (v == null || String(v).trim() === "" ? null : String(v).trim());
  const ifsc = t(b.iban)?.replace(/\s+/g, "").toUpperCase() ?? null;
  if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) throw new ApiError(400, "IFSC is 11 characters, like SBIN0070123");
  const opening = b.opening_balance === undefined ? undefined : round2(Number(b.opening_balance) || 0);
  const openingDate = b.opening_date === undefined ? undefined : t(b.opening_date)?.slice(0, 10) ?? null;
  const values = {
    ...(b.bank_name !== undefined ? { bankName: t(b.bank_name) } : {}),
    ...(b.account_number !== undefined ? { accountNumber: t(b.account_number) } : {}),
    ...(b.iban !== undefined ? { ifsc } : {}),
    ...(b.swift_code !== undefined ? { upi: t(b.swift_code) } : {}),
    ...(b.is_cash !== undefined ? { isCash: Boolean(b.is_cash) } : {}),
    ...(opening !== undefined ? { openingBalance: opening } : {}),
    ...(openingDate !== undefined ? { openingDate } : {}),
    ...(b.isActive !== undefined ? { active: Boolean(b.isActive) } : {}),
  };
  if (existing) await db.update(B).set({ ...values, updatedAt: new Date() }).where(eq(B.id, existing.id));
  else await db.insert(B).values({ accountCode: code, isCash: code === A.cash, ...values, createdBy: user.name });
  await audit(db, user, existing ? "update" : "create", "bank_account", code, `${code} ${acct.name}${opening ? ` · opening ₹${opening}` : ""}`);
  revalidateBooks();
  return bankAccountOne(code);
}

async function transfer(user: User, b: Record<string, unknown>) {
  await needStatus();
  await needBanking();
  const fromCode = String(b.fromAccountId ?? "");
  const toCode = String(b.toAccountId ?? "");
  const amount = round2(Number(b.amount) || 0);
  const fee = round2(Number(b.charges_amount) || 0);
  const date = String(b.date ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError(400, "Enter a valid date");
  if (!fromCode || !toCode || fromCode === toCode) throw new ApiError(400, "Choose two different accounts");
  if (amount <= 0) throw new ApiError(400, "Enter an amount above zero");
  if (fee < 0) throw new ApiError(400, "Bank charges can't be negative");
  const banks = await bankAccountList();
  const from = banks.find((x) => x.id === fromCode);
  const to = banks.find((x) => x.id === toCode);
  if (!from || !to) throw new ApiError(400, "Both sides must be a cash or bank account");
  const chargesCode = fee > 0 ? String(b.charges_account_id ?? "") || A.bankCharges : null;
  const lines = [
    { account: toCode, debit: amount, credit: 0, note: null as string | null },
    { account: fromCode, debit: 0, credit: amount, note: null as string | null },
  ];
  if (fee > 0 && chargesCode) {
    const payer = from.is_cash ? toCode : fromCode; // a cash deposit's fee comes out of the receiving bank
    lines.push({ account: chargesCode, debit: fee, credit: 0, note: "Bank charges" }, { account: payer, debit: 0, credit: fee, note: "Bank charges" });
  }
  await cleanLines(lines.map((l) => ({ accountId: l.account, debit: l.debit, credit: l.credit, description: l.note })), true);
  const memo = String(b.memo ?? "").trim() || `Transfer: ${from.account.name} to ${to.account.name}`;
  const reference = String(b.reference ?? "").trim() || null;
  const db = await getDb();
  const J = schema.journalEntries;
  const row = await db.transaction(async (tx) => {
    const entryNo = `CT-${pad(await nextNumber(tx, "CT"))}`;
    const [r] = await tx
      .insert(J)
      .values({ entryNo, date, narration: memo, status: "Posted", postedBy: user.name, postedAt: new Date(), voucherType: "Contra", reference, createdBy: user.name })
      .returning({ id: J.id, entryNo: J.entryNo });
    await tx.insert(schema.journalLines).values(lines.map((l) => ({ entryId: r.id, accountCode: l.account, debit: l.debit, credit: l.credit, note: l.note })));
    await audit(tx, user, "create", "journal_entry", r.id, `Contra ${entryNo} ₹${amount} · ${memo}`);
    return r;
  });
  revalidateBooks();
  return getEntry(`journal.${row.id}`);
}

async function reconcile(user: User, b: Record<string, unknown>) {
  await needBanking();
  const code = String(b.bankAccountId ?? "");
  const date = String(b.statement_date ?? "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new ApiError(400, "Enter the statement date");
  const balance = round2(Number(b.statement_closing_balance));
  if (!Number.isFinite(balance)) throw new ApiError(400, "Enter the statement closing balance");
  const ids = Array.isArray(b.journalLineIds) ? b.journalLineIds.map(String) : [];
  if (!ids.length) throw new ApiError(400, "Tick the entries that are on the statement");
  const banks = await bankAccountList();
  if (!banks.some((x) => x.id === code)) throw new ApiError(400, "Choose a bank or cash account");
  await loadBanks();
  const { keys } = await lineKeys(code, ids, date);
  const db = await getDb();
  const R = schema.bankReconciliations;
  const done = new Set((await db.select({ cleared: R.cleared }).from(R).where(eq(R.accountCode, code))).flatMap((r) => r.cleared ?? []));
  const fresh = keys.filter((k) => !done.has(k));
  if (!fresh.length) throw new ApiError(400, "Those entries are already reconciled");
  const [row] = await db.insert(R).values({ accountCode: code, statementDate: date, statementBalance: balance, status: "Completed", cleared: fresh, createdBy: user.name }).returning({ id: R.id });
  await audit(db, user, "create", "bank_reconciliation", row.id, `${code} statement ${date} · ₹${balance} · ${fresh.length} entries`);
  revalidateBooks();
  return reconciliationOne(String(row.id));
}

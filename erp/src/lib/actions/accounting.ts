"use server";

import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { features } from "@/lib/db/features";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { nextNumber, pad } from "@/lib/numbering";
import { round2 } from "@/lib/utils";
import { COMPUTED, GROUPS_FOR, SYSTEM_ACCOUNTS, type AccountKind, type AccountMap } from "@/lib/accounting/chart";
import { ACCOUNT_MAP_KEY, chartOfAccounts } from "@/lib/accounting/ledger";
import { fail, ok, reqDate, zodError, type Result } from "./util";

const NOT_READY = "The accounts tables are not in the database yet — run the database migration (0044_accounting_banking) first.";

function revalidateBooks() {
  for (const p of ["/accounts", "/accounts/journal", "/accounts/ledger", "/accounts/trial-balance", "/accounts/profit-loss", "/accounts/balance-sheet"]) revalidatePath(p);
}

/* ───────────── Journal vouchers ───────────── */

const LineInput = z.object({
  account: z.string().trim().min(1, "Choose an account"),
  debit: z.coerce.number<number>().min(0).default(0),
  credit: z.coerce.number<number>().min(0).default(0),
  note: z
    .string()
    .trim()
    .optional()
    .nullable()
    .transform((v) => v || null),
});
const JournalInput = z.object({
  id: z.number().int().optional(),
  date: reqDate,
  narration: z.string().trim().min(1, "Write what this entry is for"),
  lines: z.array(LineInput).min(2, "A journal entry needs at least two lines"),
});
export type JournalInput = z.input<typeof JournalInput>;

export async function saveJournal(input: JournalInput): Promise<Result<{ id: number; entryNo: string }>> {
  const user = await requireUser({ can: "money" });
  if (!(await features()).accounting) return fail(NOT_READY);
  const parsed = JournalInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const { id, ...d } = parsed.data;

  const lines = d.lines.map((l) => ({ ...l, debit: round2(l.debit), credit: round2(l.credit) })).filter((l) => l.debit || l.credit);
  if (lines.length < 2) return fail("Enter an amount on at least two lines");
  if (lines.some((l) => l.debit && l.credit)) return fail("A line is either a debit or a credit, not both");
  const dr = round2(lines.reduce((s, l) => s + l.debit, 0));
  const cr = round2(lines.reduce((s, l) => s + l.credit, 0));
  if (dr !== cr) return fail(`Debit ₹${dr} and credit ₹${cr} must be equal (difference ₹${round2(dr - cr)})`);
  const valid = new Set((await chartOfAccounts()).filter((a) => a.active !== false).map((a) => a.code));
  const bad = lines.find((l) => !valid.has(l.account) || COMPUTED.has(l.account));
  if (bad) return fail(COMPUTED.has(bad.account) ? "Closing stock and the profit & loss account are worked out — they cannot be posted to" : `Unknown account ${bad.account}`);

  const db = await getDb();
  const saved = await db.transaction(async (tx) => {
    let entry;
    if (id) {
      [entry] = await tx
        .update(schema.journalEntries)
        .set({ date: d.date, narration: d.narration, updatedBy: user.name })
        .where(eq(schema.journalEntries.id, id))
        .returning({ id: schema.journalEntries.id, entryNo: schema.journalEntries.entryNo });
      if (!entry) throw new Error("Journal entry not found");
      await tx.delete(schema.journalLines).where(eq(schema.journalLines.entryId, id));
    } else {
      const entryNo = `JV-${pad(await nextNumber(tx, "JV"))}`;
      [entry] = await tx.insert(schema.journalEntries).values({ entryNo, date: d.date, narration: d.narration, createdBy: user.name }).returning({ id: schema.journalEntries.id, entryNo: schema.journalEntries.entryNo });
    }
    await tx.insert(schema.journalLines).values(lines.map((l) => ({ entryId: entry.id, accountCode: l.account, debit: l.debit, credit: l.credit, note: l.note })));
    await audit(tx, user, id ? "update" : "create", "journal_entry", entry.id, `${entry.entryNo} ₹${dr} · ${d.narration}`);
    return { id: entry.id, entryNo: entry.entryNo };
  });
  revalidateBooks();
  return ok(saved);
}

export async function deleteJournal(id: number): Promise<Result<null>> {
  const user = await requireUser({ can: "money" });
  if (!(await features()).accounting) return fail(NOT_READY);
  const db = await getDb();
  const [row] = await db
    .delete(schema.journalEntries)
    .where(eq(schema.journalEntries.id, id))
    .returning({ entryNo: schema.journalEntries.entryNo, narration: schema.journalEntries.narration });
  if (!row) return fail("Journal entry not found");
  await audit(db, user, "delete", "journal_entry", id, `${row.entryNo} · ${row.narration}`);
  revalidateBooks();
  return ok(null);
}

/* ───────────── Accounts the owner adds ───────────── */

const KINDS = ["asset", "liability", "equity", "income", "expense"] as const;
const AccountInput = z
  .object({
    code: z
      .string()
      .trim()
      .regex(/^[0-9A-Za-z-]{2,12}$/, "Code: 2–12 letters, digits or -")
      .optional()
      .nullable()
      .or(z.literal("").transform(() => null)),
    /** set when editing an added account */
    existing: z.string().optional().nullable(),
    name: z.string().trim().min(2, "Give the account a name"),
    kind: z.enum(KINDS),
    group: z.string(),
    active: z.boolean().default(true),
  })
  .refine((v) => (GROUPS_FOR[v.kind] as string[]).includes(v.group), { message: "This group does not fit the account type", path: ["group"] });
export type AccountInput = z.input<typeof AccountInput>;

const RANGE: Record<AccountKind | "direct", number> = { asset: 1700, liability: 2500, equity: 3500, income: 4500, expense: 6500, direct: 5500 };

export async function saveAccount(input: AccountInput): Promise<Result<{ code: string }>> {
  const user = await requireUser({ can: "money" });
  if (!(await features()).accounting) return fail(NOT_READY);
  const parsed = AccountInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const d = parsed.data;
  const db = await getDb();
  const all = await chartOfAccounts();
  const used = new Set(all.map((a) => a.code));

  if (d.existing) {
    if (SYSTEM_ACCOUNTS.some((a) => a.code === d.existing) || d.existing.includes(":")) return fail("Built-in accounts cannot be changed");
    const [row] = await db
      .update(schema.accounts)
      .set({ name: d.name, kind: d.kind, grp: d.group, active: d.active })
      .where(eq(schema.accounts.code, d.existing))
      .returning();
    if (!row) return fail("Account not found");
    await audit(db, user, "update", "account", row.code, `${row.code} ${row.name}`);
    revalidateBooks();
    return ok({ code: row.code });
  }

  let code = d.code ?? null;
  if (code && used.has(code)) return fail(`Code ${code} is already used`);
  if (!code) {
    let n = RANGE[d.kind === "expense" && d.group === "direct" ? "direct" : d.kind];
    while (used.has(String(n))) n += 10;
    code = String(n);
  }
  if (all.some((a) => a.name.toLowerCase() === d.name.toLowerCase())) return fail(`An account named “${d.name}” already exists`);
  await db.insert(schema.accounts).values({ code, name: d.name, kind: d.kind, grp: d.group, active: d.active, createdBy: user.name });
  await audit(db, user, "create", "account", code, `${code} ${d.name}`);
  revalidateBooks();
  return ok({ code });
}

/* ───────────── Which account each cash-book / setup category and asset type goes to ───────────── */

const MapInput = z.object({ cash: z.record(z.string(), z.string()), setup: z.record(z.string(), z.string()), asset: z.record(z.string(), z.string()) });

export async function saveAccountMap(input: AccountMap): Promise<Result<null>> {
  const user = await requireUser({ can: "money" });
  const parsed = MapInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const valid = new Set((await chartOfAccounts()).map((a) => a.code));
  for (const part of Object.values(parsed.data))
    for (const [k, code] of Object.entries(part)) {
      if (!valid.has(code) || COMPUTED.has(code)) return fail(`“${k}”: choose a valid account`);
    }
  const db = await getDb();
  await db
    .insert(schema.settings)
    .values({ key: ACCOUNT_MAP_KEY, value: parsed.data })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value: parsed.data } });
  await audit(db, user, "update", "settings", ACCOUNT_MAP_KEY, "Account mapping");
  revalidateBooks();
  return ok(null);
}

import "server-only";
import { eq, sql } from "drizzle-orm";
import type { DB, Tx } from "./db";
import { counters } from "./db/schema";

/** Atomically increments and returns the next number for a counter key. */
export async function nextNumber(db: DB | Tx, key: string): Promise<number> {
  const [row] = await db
    .insert(counters)
    .values({ key, value: 1 })
    .onConflictDoUpdate({ target: counters.key, set: { value: sql`${counters.value} + 1` } })
    .returning({ value: counters.value });
  return row.value;
}

export const pad = (n: number, width = 4) => String(n).padStart(width, "0");

export async function nextDocNo(db: DB | Tx, prefix: "FS" | "SO" | "BO" | "C", width = 4) {
  return `${prefix}-${pad(await nextNumber(db, prefix), width)}`;
}

/** After a delete: point the counter at the highest number still in use, so trial numbers are reused (SO-0001 again). */
export async function resetCounterToMax(db: DB | Tx, prefix: "FS" | "SO" | "BO" | "C", table: "sales" | "orders" | "bulk_orders" | "customers", column: "bill_no" | "order_no" | "code") {
  const res = await db.execute(
    sql`select coalesce(max(cast(substring(${sql.identifier(column)} from ${prefix.length + 2}::int) as integer)), 0) as n from ${sql.identifier(table)} where ${sql.identifier(column)} ~ ${"^" + prefix + "-[0-9]+$"}`,
  );
  const rows = (Array.isArray(res) ? res : ((res as unknown as { rows: unknown[] }).rows ?? [])) as { n: number | string }[];
  const n = Number(rows[0]?.n ?? 0);
  await db.update(counters).set({ value: n }).where(eq(counters.key, prefix));
  return n;
}

/**
 * The next number that is not already on a bill / order. If the counter fell behind the numbers in the table (a
 * restored backup, an import, a reset), it is moved up to the highest number in use first — so a save never fails
 * on a duplicate SO-0001.
 */
export async function nextFreeDocNo(db: DB | Tx, prefix: "FS" | "SO" | "BO" | "C", table: "sales" | "orders" | "bulk_orders" | "customers", column: "bill_no" | "order_no" | "code") {
  for (let i = 0; i < 3; i++) {
    const no = await nextDocNo(db, prefix);
    const res = await db.execute(sql`select 1 from ${sql.identifier(table)} where ${sql.identifier(column)} = ${no} limit 1`);
    const rows = (Array.isArray(res) ? res : ((res as unknown as { rows: unknown[] }).rows ?? [])) as unknown[];
    if (!rows.length) return no;
    await resetCounterToMax(db, prefix, table, column);
  }
  return nextDocNo(db, prefix);
}

/** A database error with its real reason (drizzle shows only "Failed query: …" with the SQL). */
export function dbErrorText(e: unknown) {
  const c = (e as { cause?: { message?: string; detail?: string; code?: string } })?.cause;
  if (c?.code === "23505") return `That number is already used — please try again. (${c.detail ?? c.message})`;
  if (c?.message) return `Could not save: ${c.message}${c.detail ? ` (${c.detail})` : ""}`;
  return (e as Error)?.message ?? "Could not save";
}

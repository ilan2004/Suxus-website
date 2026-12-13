import "server-only";
import { asc, sql } from "drizzle-orm";
import { getDb, schema } from "./db";
import { features } from "./db/features";
import { getSetting, type ThreadSettings } from "./settings";

const r2 = (n: number) => Math.round(n * 100) / 100;
/** Stitching / bulk order statuses at which the garments have been sewn (thread used). */
export const SEWN_ORDER = ["Stitching", "Ready", "Delivered"];
/** Corporate staff statuses at which his garments have been sewn. */
export const SEWN_STAFF = ["Stitched", "Ready", "Collected"];

export const conesPerPiece = (t: ThreadSettings, item: string) => t.perPiece[item] ?? t.other;

/**
 * Thread stock in cones: opening + bought ± corrections − used. Used = the garments sewn on orders dated from the first
 * thread entry on (stitching orders and bulk orders at Stitching / Ready / Delivered, corporate staff at Stitched or
 * later — not those whose own stitching order is billed to the company, that order already counts) × cones per piece.
 */
export async function threadStock() {
  const db = await getDb();
  const t = await getSetting("thread");
  const entries = await db.select().from(schema.threadEntries).orderBy(asc(schema.threadEntries.date), asc(schema.threadEntries.id));
  const start = entries[0]?.date ?? null;
  const into = entries.reduce((s, e) => s + e.cones, 0);
  const by = new Map<string, { item: string; source: string; pieces: number }>();
  if (start) {
    const add = (rows: { item: string; pieces: number }[], source: string) => {
      for (const r of rows) {
        const k = `${source}|${r.item}`;
        const x = by.get(k) ?? { item: r.item, source, pieces: 0 };
        x.pieces += Number(r.pieces);
        by.set(k, x);
      }
    };
    const list = (a: string[]) =>
      sql.join(
        a.map((x) => sql`${x}`),
        sql`, `,
      );
    const q = async (s: ReturnType<typeof sql>) => {
      const res = await db.execute(s);
      return (Array.isArray(res) ? res : (res as { rows: unknown[] }).rows) as { item: string; pieces: number }[];
    };
    add(
      await q(
        sql`select oi.item, sum(oi.qty)::int as pieces from order_items oi join orders o on o.id = oi.order_id where o.status in (${list(SEWN_ORDER)}) and o.date >= ${start} group by oi.item`,
      ),
      "Stitching orders",
    );
    add(
      await q(
        sql`select bi.item, sum(bi.qty)::int as pieces from bulk_order_items bi join bulk_orders b on b.id = bi.bulk_order_id where b.status in (${list(SEWN_ORDER)}) and b.date >= ${start} group by bi.item`,
      ),
      "Bulk orders",
    );
    const f = await features();
    if (f.corporate)
      add(
        await q(
          sql`select cs.item, sum(cs.qty)::int as pieces from corporate_staff cs join corporate_orders co on co.id = cs.corporate_order_id where cs.status in (${list(SEWN_STAFF)}) and co.date >= ${start} ${f.coOrder ? sql`and cs.order_id is null` : sql``} group by cs.item`,
        ),
        "Corporate orders",
      );
  }
  const used = [...by.values()]
    .map((u) => ({ ...u, perPiece: conesPerPiece(t, u.item), cones: r2(u.pieces * conesPerPiece(t, u.item)) }))
    .sort((a, b) => b.cones - a.cones || a.item.localeCompare(b.item));
  const usedCones = r2(used.reduce((s, u) => s + u.cones, 0));
  const balance = r2(into - usedCones);
  // garments sewn that have no figure yet (nothing is taken off for them)
  const unset = [...new Set(used.filter((u) => u.perPiece === 0 && u.pieces > 0).map((u) => u.item))];
  return { settings: t, entries, start, into: r2(into), used, usedCones, balance, low: entries.length > 0 && balance <= t.lowCones, unset };
}
export type ThreadStock = Awaited<ReturnType<typeof threadStock>>;

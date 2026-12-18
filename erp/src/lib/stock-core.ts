import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { schema } from "@/lib/db";
import { col, fabricsExt } from "@/lib/db/ext";
import { audit } from "@/lib/audit";
import type { Session } from "@/lib/auth";
import { round2 } from "@/lib/utils";

/*
 * Stock movements that run inside a caller's transaction (Add stock, and Scan bill — the purchase and its stock are
 * saved together, so a failure saves neither). Not server actions: only server code calls these.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tx = any;
const c = (col: unknown) => col as never;

/** Locks the fabric row and reads Bought, Sold and cost — everything a stock movement needs. */
export async function lockFabric(tx: Tx, fabricId: number) {
  const [f] = await tx
    .select({
      id: schema.fabrics.id,
      code: schema.fabrics.code,
      unit: schema.fabrics.unit,
      purchaseMtr: schema.fabrics.purchaseMtr,
      costPerMtr: schema.fabrics.costPerMtr,
      openingMtr: col.fabricOpeningMtr,
    })
    .from(schema.fabrics)
    .where(eq(schema.fabrics.id, fabricId))
    .for("update");
  if (!f) return null;
  // Same rule as everywhere else: Sold = metres on bills that are not cancelled
  const [s] = await tx
    .select({ sold: sql<number>`coalesce(sum(${c(schema.saleItems.metres)}),0)`.mapWith(Number) })
    .from(schema.saleItems)
    .innerJoin(schema.sales, eq(schema.sales.id, schema.saleItems.saleId))
    .where(and(eq(schema.saleItems.fabricId, fabricId), eq(schema.sales.cancelled, false)));
  return { ...f, sold: round2(s.sold) };
}

/** First movement on this fabric: remember the first entry, so opening-stock capital stays as it was. */
export async function openingSnapshot(tx: Tx, f: { id: number; purchaseMtr: number; costPerMtr: number; openingMtr: number | null }) {
  if (f.openingMtr == null) await tx.update(fabricsExt).set({ openingMtr: f.purchaseMtr, openingCostPerMtr: f.costPerMtr }).where(eq(fabricsExt.id, f.id));
}

/**
 * Stock received: adds the NEW quantity to Bought (never replaces it). If the lot's rate differs, the cost becomes the
 * weighted average of the stock on hand and the new lot. Roles that may not see costs keep the current cost.
 */
export async function receiveStock(
  tx: Tx,
  user: Session,
  d: { fabricId: number; metres: number; rate?: number | null; date: string; supplierId?: number | null; billNo?: string | null; remarks?: string | null },
  seesCost: boolean,
) {
  const f = await lockFabric(tx, d.fabricId);
  if (!f) return null;
  if (f.unit === "piece" && !Number.isInteger(d.metres)) return { error: `${f.code}: pieces are whole numbers` };
  const metres = round2(d.metres);
  const oldRate = f.costPerMtr;
  const lotRate = seesCost && d.rate != null ? round2(d.rate) : oldRate;
  const balanceBefore = round2(f.purchaseMtr - f.sold);
  // new rate = (old balance × old rate + new metres × new rate) / (old balance + new metres)
  // Stock already at or below zero has no value left to average with; an unpriced fabric (cost 0) takes the lot's rate.
  const onHand = Math.max(0, balanceBefore);
  const newRate = lotRate === oldRate ? oldRate : oldRate === 0 ? lotRate : round2((onHand * oldRate + metres * lotRate) / (onHand + metres));
  const boughtAfter = round2(f.purchaseMtr + metres);
  const balanceAfter = round2(boughtAfter - f.sold);
  await openingSnapshot(tx, f);
  await tx.update(schema.fabrics).set({ purchaseMtr: boughtAfter, costPerMtr: newRate, updatedAt: new Date() }).where(eq(schema.fabrics.id, f.id));
  const [m] = await tx
    .insert(schema.fabricStockMoves)
    .values({
      fabricId: f.id,
      kind: "receipt",
      date: d.date,
      metres,
      rate: lotRate,
      supplierId: d.supplierId ?? null,
      billNo: d.billNo ?? null,
      remarks: d.remarks ?? null,
      boughtAfter,
      balanceAfter,
      rateBefore: oldRate,
      rateAfter: newRate,
      createdBy: user.name,
    })
    .returning({ id: schema.fabricStockMoves.id });
  await audit(tx, user, "update", "fabric", f.id, `${f.code}: +${metres} ${f.unit === "piece" ? "pcs" : "m"} stock received${d.billNo ? ` (bill ${d.billNo})` : ""}`);
  return { id: m.id as number, code: f.code as string, metres, boughtBefore: f.purchaseMtr as number, boughtAfter, sold: f.sold as number, balanceBefore, balanceAfter, rateBefore: oldRate as number, rateAfter: newRate as number };
}

/**
 * A correction (+ / −) with a reason — the same as Adjust stock. Never takes off more than is in stock (what is sold
 * stays sold). Used when a scanned bill is corrected after its stock went in.
 */
export async function correctStock(tx: Tx, user: Session, d: { fabricId: number; metres: number; date: string; reason: string }) {
  const f = await lockFabric(tx, d.fabricId);
  if (!f) return { error: "Item not found" };
  if (f.unit === "piece" && !Number.isInteger(d.metres)) return { error: `${f.code}: pieces are whole numbers` };
  const u = f.unit === "piece" ? "pcs" : "m";
  const metres = round2(d.metres);
  const balanceBefore = round2(f.purchaseMtr - f.sold);
  const boughtAfter = round2(f.purchaseMtr + metres);
  const balanceAfter = round2(boughtAfter - f.sold);
  if (metres < 0 && balanceAfter < 0) return { error: `${f.code}: only ${balanceBefore} ${u} is in stock (the rest is sold) — cannot take off ${-metres} ${u}` };
  await openingSnapshot(tx, f);
  await tx.update(schema.fabrics).set({ purchaseMtr: boughtAfter, updatedAt: new Date() }).where(eq(schema.fabrics.id, f.id));
  const [m] = await tx
    .insert(schema.fabricStockMoves)
    .values({ fabricId: f.id, kind: "adjust", date: d.date, metres, remarks: d.reason, boughtAfter, balanceAfter, rateBefore: f.costPerMtr, rateAfter: f.costPerMtr, createdBy: user.name })
    .returning({ id: schema.fabricStockMoves.id });
  await audit(tx, user, "update", "fabric", f.id, `${f.code}: stock adjusted ${metres > 0 ? "+" : ""}${metres} ${u} — ${d.reason}`);
  return { id: m.id as number, code: f.code as string, balanceAfter };
}

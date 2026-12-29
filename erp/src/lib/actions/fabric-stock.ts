"use server";

import { revalidatePath } from "next/cache";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { col, fabricsExt } from "@/lib/db/ext";
import { features } from "@/lib/db/features";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { can } from "@/lib/permissions";
import { getSetting } from "@/lib/settings";
import { autoMrp } from "@/lib/mrp";
import { round2 } from "@/lib/utils";
import { fail, ok, optId, optText, reqDate, zodError, type Result } from "./util";
import { lockFabric, openingSnapshot, receiveStock } from "@/lib/stock-core";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Tx = any;
const c = (col: unknown) => col as never;

export type StockMoveResult = {
  id: number;
  code: string;
  metres: number;
  boughtBefore: number;
  boughtAfter: number;
  sold: number;
  balanceBefore: number;
  balanceAfter: number;
  /** Cost / metre — null for roles that may not see cost prices. */
  rateBefore: number | null;
  rateAfter: number | null;
};

const NOT_YET = "Add stock is not available yet — the database update for it has not run";

function done() {
  revalidatePath("/fabrics", "layout");
  revalidatePath("/opening-stock");
  revalidatePath("/capital");
  revalidatePath("/");
}

/* ───── Add stock (more of the same cloth arrived) ───── */

const AddStockInput = z.object({
  fabricId: z.number().int().positive(),
  metres: z.coerce.number<number>().positive("Enter the metres that arrived").max(100000),
  /** Cost / metre of this lot. Ignored (current cost kept) for roles that may not see cost prices. */
  rate: z.coerce.number<number>().min(0).optional().nullable(),
  date: reqDate,
  supplierId: optId,
  billNo: optText,
  remarks: optText,
});
export type AddStockInput = z.input<typeof AddStockInput>;

/**
 * Adds the NEW metres to the fabric's Bought total (never replaces it). If the lot's rate differs, the fabric's
 * cost becomes the weighted average of the stock on hand and the new lot.
 */
export async function addStock(input: AddStockInput): Promise<Result<StockMoveResult>> {
  const user = await requireUser();
  if (!(await features()).stock) return fail(NOT_YET);
  const parsed = AddStockInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const d = parsed.data;
  const seesCost = can(user.role, "costs");
  const db = await getDb();
  const res = await db.transaction(async (tx: Tx) => {
    return receiveStock(tx, user, d, seesCost);
  });
  if (!res) return fail("Fabric not found");
  if ("error" in res) return fail(String(res.error));
  done();
  return ok(seesCost ? res : { ...res, rateBefore: null, rateAfter: null });
}

/* ───── Adjust stock (corrections only) ───── */

const AdjustInput = z.object({
  fabricId: z.number().int().positive(),
  metres: z.coerce
    .number<number>()
    .refine((n) => n !== 0, "Enter a plus or minus figure")
    .refine((n) => Math.abs(n) <= 100000, "Too large"),
  date: reqDate,
  reason: z.string().trim().min(3, "A reason is required (damage, shortage, counting mistake…)"),
});
export type AdjustInput = z.input<typeof AdjustInput>;

/** A correction (+ or −) with a required reason. Logged separately from receipts; the cost per metre is unchanged. */
export async function adjustStock(input: AdjustInput): Promise<Result<StockMoveResult>> {
  const user = await requireUser({ can: "delete" });
  if (!(await features()).stock) return fail(NOT_YET);
  const parsed = AdjustInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const d = parsed.data;
  const db = await getDb();
  const res = await db.transaction(async (tx: Tx) => {
    const f = await lockFabric(tx, d.fabricId);
    if (!f) return { error: "Fabric not found" };
    if (f.unit === "piece" && !Number.isInteger(d.metres)) return { error: "Pieces are whole numbers" };
    const metres = round2(d.metres);
    const balanceBefore = round2(f.purchaseMtr - f.sold);
    const boughtAfter = round2(f.purchaseMtr + metres);
    const balanceAfter = round2(boughtAfter - f.sold);
    if (metres < 0 && balanceAfter < 0) return { error: `Only ${balanceBefore} m is in stock — cannot take off ${-metres} m` };
    await openingSnapshot(tx, f);
    await tx
      .update(schema.fabrics)
      .set({ purchaseMtr: boughtAfter, updatedAt: new Date() })
      .where(eq(schema.fabrics.id, f.id));
    const [m] = await tx
      .insert(schema.fabricStockMoves)
      .values({
        fabricId: f.id,
        kind: "adjust",
        date: d.date,
        metres,
        remarks: d.reason,
        boughtAfter,
        balanceAfter,
        rateBefore: f.costPerMtr,
        rateAfter: f.costPerMtr,
        createdBy: user.name,
      })
      .returning({ id: schema.fabricStockMoves.id });
    await audit(tx, user, "update", "fabric", f.id, `${f.code}: stock adjusted ${metres > 0 ? "+" : ""}${metres} m — ${d.reason}`);
    return { id: m.id, code: f.code, metres, boughtBefore: f.purchaseMtr, boughtAfter, sold: f.sold, balanceBefore, balanceAfter, rateBefore: f.costPerMtr, rateAfter: f.costPerMtr };
  });
  if ("error" in res) return fail(String(res.error));
  done();
  return ok(can(user.role, "costs") ? res : { ...res, rateBefore: null, rateAfter: null });
}

/* ───── A piece to be cut: count it in metres ───── */

const InMetres = z.object({
  fabricId: z.number().int().positive(),
  /** Metres in ONE piece */
  metres: z.coerce.number<number>().positive("Enter the length of one piece").max(1000, "Too long"),
  saleRate: z.coerce.number<number>().positive("Enter the rate per metre").max(1000000),
});

/**
 * An item bought as pieces but sold by the metre (a 2.40 m corduroy piece cut for two shirts): 1 pc of ₹160 becomes
 * 2.4 m of ₹66.67. The stock value stays the same; the supplier's bill keeps its piece. Only before its first bill or
 * stock entry — those figures are in pieces.
 */
export async function countInMetres(input: z.input<typeof InMetres>): Promise<Result<{ code: string; metres: number }>> {
  const user = await requireUser({ can: "delete" });
  const parsed = InMetres.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const d = parsed.data;
  const each = round2(d.metres);
  const pct = (await getSetting("shop")).mrpMarkupPct ?? 20;
  const db = await getDb();
  const res = await db.transaction(async (tx: Tx) => {
    const F = schema.fabrics;
    const [f] = await tx.select().from(F).where(eq(F.id, d.fabricId)).for("update");
    if (!f) return { error: "Fabric not found" };
    if (f.unit !== "piece") return { error: `${f.code} is already counted in metres` };
    if (!(f.purchaseMtr > 0)) return { error: `${f.code} has no stock` };
    const [{ n }] = await tx
      .select({ n: sql<number>`(select count(*) from sale_items where fabric_id = ${f.id}) + (select count(*) from fabric_stock_moves where fabric_id = ${f.id})`.mapWith(Number) })
      .from(F)
      .where(eq(F.id, f.id));
    if (n > 0) return { error: `${f.code} already has bills or stock entries — its unit cannot be changed now` };
    const metres = round2(f.purchaseMtr * each);
    const saleRate = round2(d.saleRate);
    // the supplier's MRP is for the whole piece; an automatic (or missing) one follows the new rate
    const printed = f.mrp && f.mrpSource && f.mrpSource !== "auto" ? round2(f.mrp / each) : null;
    await tx
      .update(F)
      .set({
        unit: "metre",
        purchaseMtr: metres,
        costPerMtr: round2(f.costPerMtr / each),
        saleRate,
        mrp: printed ?? autoMrp(saleRate, pct),
        mrpSource: printed ? f.mrpSource : "auto",
        familyPrice: f.familyPrice ? round2(f.familyPrice / each) : null,
        pieceMtr: null,
        updatedAt: new Date(),
      })
      .where(eq(F.id, f.id));
    await audit(tx, user, "update", "fabric", f.id, `${f.code}: ${f.purchaseMtr} pc × ${each} m now counted in metres — ${metres} m at ₹${saleRate} / m`);
    return { code: f.code as string, metres };
  });
  if ("error" in res) return fail(String(res.error));
  done();
  return ok(res);
}

/* ───── Undo (the latest movement of a fabric only) ───── */

/** Takes back the most recent stock movement of its fabric — e.g. 50 typed instead of 5. Restores Bought and the cost. */
export async function undoStockMove(id: number): Promise<Result<{ code: string; balanceAfter: number }>> {
  const user = await requireUser();
  if (!(await features()).stock) return fail(NOT_YET);
  const db = await getDb();
  const res = await db.transaction(async (tx: Tx) => {
    const [m] = await tx.select().from(schema.fabricStockMoves).where(eq(schema.fabricStockMoves.id, id));
    if (!m) return { error: "Already undone" };
    // The person who added it may undo it straight away (toast Undo); otherwise only Owner / Partner
    const fresh = m.createdBy === user.name && Date.now() - new Date(m.createdAt).getTime() < 10 * 60_000;
    if (!fresh && !can(user.role, "delete")) return { error: "Only the Owner or a Partner can undo this" };
    const f = await lockFabric(tx, m.fabricId);
    if (!f) return { error: "Fabric not found" };
    const [latest] = await tx
      .select({ id: schema.fabricStockMoves.id })
      .from(schema.fabricStockMoves)
      .where(eq(schema.fabricStockMoves.fabricId, m.fabricId))
      .orderBy(desc(schema.fabricStockMoves.id))
      .limit(1);
    if (latest?.id !== m.id) return { error: "Only the latest stock entry of a fabric can be undone — use Adjust stock instead" };
    const bought = round2(f.purchaseMtr - m.metres);
    const balanceAfter = round2(bought - f.sold);
    if (balanceAfter < 0) return { error: `Cannot undo: ${f.sold} m has already been sold` };
    const [{ n }] = await tx
      .select({ n: sql<number>`count(*)`.mapWith(Number) })
      .from(schema.fabricStockMoves)
      .where(eq(schema.fabricStockMoves.fabricId, m.fabricId));
    await tx
      .update(schema.fabrics)
      .set({
        purchaseMtr: bought,
        // put the cost back only if nobody changed it by hand since
        ...(m.rateBefore != null && f.costPerMtr === m.rateAfter ? { costPerMtr: m.rateBefore } : {}),
        updatedAt: new Date(),
      })
      .where(eq(schema.fabrics.id, f.id));
    // no movement left → the first entry is again the whole story
    if (n === 1) await tx.update(fabricsExt).set({ openingMtr: null, openingCostPerMtr: null }).where(eq(fabricsExt.id, f.id));
    await tx.delete(schema.fabricStockMoves).where(eq(schema.fabricStockMoves.id, m.id));
    await audit(tx, user, "delete", "fabric", f.id, `${f.code}: undid stock ${m.kind === "receipt" ? "receipt" : "adjustment"} of ${m.metres} m`);
    return { code: f.code, balanceAfter };
  });
  if ("error" in res) return fail(String(res.error));
  done();
  return ok(res);
}

/* ───── Count a stock entry as opening stock ───── */

/**
 * A stock entry that was really part of the first (opening) stock — e.g. the partner's cloth entered as 0 m and then
 * added with Add stock. Folds its metres into the first entry (so the partner's opening-stock capital counts them)
 * and removes the entry. Bought, Sold and the balance do not change. Owner / Partner only; only fabrics brought in
 * by a partner.
 */
export async function stockMoveToOpening(id: number): Promise<Result<{ code: string; openingMtr: number }>> {
  const user = await requireUser({ can: "delete" });
  if (!(await features()).stock) return fail(NOT_YET);
  const db = await getDb();
  const res = await db.transaction(async (tx: Tx) => {
    const [m] = await tx.select().from(schema.fabricStockMoves).where(eq(schema.fabricStockMoves.id, id));
    if (!m) return { error: "This entry is no longer there" };
    if (m.kind !== "receipt") return { error: "Only a stock received entry can be counted as opening stock" };
    const f = await lockFabric(tx, m.fabricId);
    if (!f) return { error: "Fabric not found" };
    const [x] = await tx
      .select({ broughtInBy: schema.fabrics.broughtInBy, openingCost: col.fabricOpeningCost })
      .from(schema.fabrics)
      .where(eq(schema.fabrics.id, f.id));
    if (!x?.broughtInBy) return { error: "This fabric is a business purchase — set “Brought in by” on the fabric first" };
    const before = f.openingMtr ?? round2(f.purchaseMtr - m.metres);
    const beforeRate = x.openingCost ?? m.rateBefore ?? f.costPerMtr;
    const openingMtr = round2(before + m.metres);
    // the opening rate: this entry's rate when the first entry had no metres, else the average of the two
    const lotRate = m.rate ?? beforeRate;
    const openingRate = before <= 0 ? lotRate : round2((before * beforeRate + m.metres * lotRate) / openingMtr);
    await tx.delete(schema.fabricStockMoves).where(eq(schema.fabricStockMoves.id, m.id));
    // the first entry is written out (metres and rate), so it stays right whatever entries come later
    await tx.update(fabricsExt).set({ openingMtr, openingCostPerMtr: openingRate }).where(eq(fabricsExt.id, f.id));
    await audit(
      tx,
      user,
      "update",
      "fabric",
      f.id,
      `${f.code}: stock entry of ${m.metres} m (${m.date}) counted as opening stock of ${x.broughtInBy} — opening now ${openingMtr} m`,
    );
    return { code: f.code, openingMtr };
  });
  if ("error" in res) return fail(String(res.error));
  done();
  return ok(res);
}

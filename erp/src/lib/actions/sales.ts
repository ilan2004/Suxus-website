"use server";

import { revalidatePath } from "next/cache";
import { c } from "@/lib/db/sql";
import { and, eq, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type Tx } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { resetCounterToMax, nextFreeDocNo } from "@/lib/numbering";
import { postCash, removeCash } from "@/lib/cashbook";
import { round2 } from "@/lib/utils";
import { intlOrAsTyped } from "@/lib/phone";
import { fail, money, ok, optId, optText, reqDate, zodError, type Result } from "./util";
import { recalcOrder } from "@/lib/order-calc";
import { chargeLinkedBill } from "@/lib/sale-rules";
import { getSetting, getSettings } from "@/lib/settings";
import { WEB_SELLER } from "@/lib/web-shop";

const SaleInput = z.object({
  date: reqDate,
  customerId: optId,
  customerName: optText,
  phone: optText,
  items: z
    .array(
      z.object({
        fabricId: z.number().int().positive().nullable(),
        description: z.string().trim().min(1, "Item description is required"),
        metres: z.coerce.number<number>().positive("Metres must be more than 0"),
        rate: z.coerce.number<number>().min(0),
      }),
    )
    .min(1, "Add at least one fabric"),
  discount: money,
  paymentMode: z.string().min(1),
  soldById: optId,
  stitchingHere: z.boolean().default(false),
  orderId: optId,
  remarks: optText,
  /** Paid from this partner's capital (family bills) — no cash in the shop; comes off the partner's capital */
  partner: optText,
  /** Allow selling more metres than the stock shows. */
  force: z.boolean().default(false),
});
export type SaleInput = z.input<typeof SaleInput>;

/** A partner from Settings → Partners (not the Business Account), or null; false = not a partner. */
async function partnerOf(name: string | null | undefined): Promise<string | null | false> {
  if (!name) return null;
  const { partner } = (await getSettings()).lists;
  return partner.includes(name) && name !== "Business Account" ? name : false;
}

/** Items counted in pieces take whole numbers only. */
async function piecesError(items: { fabricId?: number | null; metres: number }[]) {
  const ids = [...new Set(items.filter((i) => i.fabricId && !Number.isInteger(i.metres)).map((i) => i.fabricId!))];
  if (!ids.length) return null;
  const db = await getDb();
  const rows = await db.select({ code: schema.fabrics.code, unit: schema.fabrics.unit }).from(schema.fabrics).where(sql`${c(schema.fabrics.id)} in ${ids}`);
  const bad = rows.filter((r) => r.unit === "piece").map((r) => r.code);
  return bad.length ? `${bad.join(", ")}: pieces are whole numbers` : null;
}

async function stockShortfalls(tx: Tx, items: { fabricId: number | null; metres: number }[], excludeSaleId?: number) {
  const need = new Map<number, number>();
  for (const i of items) if (i.fabricId) need.set(i.fabricId, (need.get(i.fabricId) ?? 0) + i.metres);
  const short: string[] = [];
  for (const [fabricId, metres] of need) {
    const [f] = await tx.select({ code: schema.fabrics.code, purchaseMtr: schema.fabrics.purchaseMtr }).from(schema.fabrics).where(eq(schema.fabrics.id, fabricId));
    const [s] = await tx
      .select({ sold: sql<number>`coalesce(sum(${c(schema.saleItems.metres)}),0)`.mapWith(Number) })
      .from(schema.saleItems)
      .innerJoin(schema.sales, eq(schema.sales.id, schema.saleItems.saleId))
      .where(and(eq(schema.saleItems.fabricId, fabricId), eq(schema.sales.cancelled, false), excludeSaleId ? ne(schema.sales.id, excludeSaleId) : undefined));
    const balance = round2((f?.purchaseMtr ?? 0) - s.sold);
    if (metres > balance) short.push(`${f?.code}: only ${balance} m left`);
  }
  return short;
}

export async function createSale(input: SaleInput): Promise<Result<{ id: number; billNo: string; needsConfirm?: string[] }>> {
  const user = await requireUser();
  const parsed = SaleInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const d = parsed.data;
  const partner = await partnerOf(d.partner);
  if (partner === false) return fail("Choose a partner from the list");
  const pcErr = await piecesError(d.items);
  if (pcErr) return fail(pcErr);
  const db = await getDb();

  try {
    const result = await db.transaction(async (tx) => {
      if (!d.force) {
        const short = await stockShortfalls(tx, d.items);
        if (short.length) return { id: 0, billNo: "", needsConfirm: short };
      }

      let customerName = d.customerName;
      let phone = intlOrAsTyped(d.phone);
      if (d.customerId) {
        const [c] = await tx.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
        customerName = c?.name ?? customerName;
        phone = c?.phone ?? phone;
      }

      const lines = d.items.map((i) => ({ ...i, amount: round2(i.metres * i.rate) }));
      const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0));
      if (d.discount > subtotal) throw new Error("Discount is more than the bill amount");
      const net = round2(subtotal - d.discount);
      const billNo = await nextFreeDocNo(tx, "FS", "sales", "bill_no");
      const stitchingHere = d.stitchingHere || !!d.orderId;

      const [sale] = await tx
        .insert(schema.sales)
        .values({
          billNo,
          createdBy: user.name,
          date: d.date,
          customerId: d.customerId ?? null,
          customerName,
          phone,
          subtotal,
          discount: d.discount,
          net,
          paymentMode: d.paymentMode,
          soldById: d.soldById ?? null,
          stitchingHere,
          orderId: d.orderId ?? null,
          remarks: d.remarks,
          partner: stitchingHere ? null : partner,
        })
        .returning();
      await tx.insert(schema.saleItems).values(lines.map((l) => ({ ...l, saleId: sale.id })));

      if (d.orderId) {
        await tx.update(schema.orders).set({ saleId: sale.id }).where(eq(schema.orders.id, d.orderId));
        await chargeLinkedBill(tx, d.orderId, sale.id);
        await recalcOrder(tx, d.orderId);
      }
      // Fabric bought for stitching here is paid through the order, so no cash entry for it; nor when a partner pays
      if (!stitchingHere && !partner) {
        await postCash(tx, {
          source: "sale",
          sourceId: sale.id,
          date: d.date,
          particulars: `${billNo} · ${customerName ?? "Walk-in"}`,
          category: "Fabric Sale",
          amountIn: net,
          mode: d.paymentMode,
        });
      }
      await audit(tx, user, "create", "sale", sale.id, `${billNo} ₹${net}`);
      return { id: sale.id, billNo };
    });
    revalidatePath("/sales");
    revalidatePath("/fabrics");
    revalidatePath("/");
    return ok(result);
  } catch (e) {
    return fail((e as Error).message);
  }
}

/**
 * Corrects a saved bill — metres, rates, fabrics, discount, payment mode, customer, date, remarks. The bill number
 * stays; stock follows the new metres (the bill's old metres are given back first), the cash-book entry and a linked
 * stitching order are worked out again, and the change is logged with the old and new figures.
 */
export async function updateSale(id: number, input: SaleInput): Promise<Result<{ id: number; billNo: string; needsConfirm?: string[] }>> {
  const user = await requireUser({ can: "delete" });
  const parsed = SaleInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const d = parsed.data;
  const partner = await partnerOf(d.partner);
  if (partner === false) return fail("Choose a partner from the list");
  const pcErr = await piecesError(d.items);
  if (pcErr) return fail(pcErr);
  const db = await getDb();
  try {
    const result = await db.transaction(async (tx) => {
      const [old] = await tx.select().from(schema.sales).where(eq(schema.sales.id, id)).for("update");
      if (!old) throw new Error("Bill not found");
      if (old.cancelled) throw new Error("This bill is cancelled — it cannot be edited");
      if (!d.force) {
        const short = await stockShortfalls(tx, d.items, id);
        if (short.length) return { id, billNo: old.billNo, needsConfirm: short };
      }
      let customerName = d.customerName;
      let phone = intlOrAsTyped(d.phone);
      if (d.customerId) {
        const [cu] = await tx.select().from(schema.customers).where(eq(schema.customers.id, d.customerId));
        customerName = cu?.name ?? customerName;
        phone = cu?.phone ?? phone;
      }
      const lines = d.items.map((i) => ({ ...i, amount: round2(i.metres * i.rate) }));
      const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0));
      if (d.discount > subtotal) throw new Error("Discount is more than the bill amount");
      const net = round2(subtotal - d.discount);
      const oldItems = await tx.select().from(schema.saleItems).where(eq(schema.saleItems.saleId, id));
      // The order link stays as it was (a bill is linked to its order from the order)
      const stitchingHere = old.orderId ? true : d.stitchingHere;
      await tx
        .update(schema.sales)
        .set({
          date: d.date,
          customerId: d.customerId ?? null,
          customerName,
          phone,
          subtotal,
          discount: d.discount,
          net,
          paymentMode: d.paymentMode,
          soldById: d.soldById ?? null,
          stitchingHere,
          remarks: d.remarks,
          // On an order of a partner's own account the fabric stays charged to his capital
          partner: old.orderId ? old.partner : stitchingHere ? null : partner,
        })
        .where(eq(schema.sales.id, id));
      await tx.delete(schema.saleItems).where(eq(schema.saleItems.saleId, id));
      await tx.insert(schema.saleItems).values(lines.map((l) => ({ ...l, saleId: id })));
      if (old.orderId) await recalcOrder(tx, old.orderId);
      if (!stitchingHere && !partner) {
        await postCash(tx, {
          source: "sale",
          sourceId: id,
          date: d.date,
          particulars: `${old.billNo} · ${customerName ?? "Walk-in"}`,
          category: "Fabric Sale",
          amountIn: net,
          mode: d.paymentMode,
        });
      } else await removeCash(tx, "sale", id);
      const fmt = (items: { description: string; metres: number; rate: number }[]) => items.map((i) => `${i.description} ${i.metres} m × ₹${i.rate}`).join("; ");
      await audit(tx, user, "update", "sale", id, `${old.billNo} edited — was: ${fmt(oldItems)} · net ₹${old.net} → now: ${fmt(lines)} · net ₹${net}`);
      return { id, billNo: old.billNo };
    });
    revalidatePath("/sales");
    revalidatePath(`/sales/${id}`);
    revalidatePath("/fabrics");
    revalidatePath("/");
    return ok(result);
  } catch (e) {
    return fail((e as Error).message);
  }
}

export async function cancelSale(id: number, reason: string): Promise<Result<null>> {
  const user = await requireUser({ can: "delete" });
  const db = await getDb();
  await db.transaction(async (tx) => {
    const [sale] = await tx
      .update(schema.sales)
      .set({ cancelled: true, remarks: sql`coalesce(${c(schema.sales.remarks)} || ' · ', '') || ${"Cancelled: " + reason}` })
      .where(and(eq(schema.sales.id, id), ne(schema.sales.cancelled, true)))
      .returning();
    if (!sale) return;
    await removeCash(tx, "sale", id);
    if (sale.orderId) {
      await tx.update(schema.orders).set({ saleId: null }).where(eq(schema.orders.id, sale.orderId));
      await recalcOrder(tx, sale.orderId);
    }
    await audit(tx, user, "update", "sale", id, `cancelled: ${reason}`);
  });
  revalidatePath("/sales");
  revalidatePath(`/sales/${id}`);
  revalidatePath("/fabrics");
  return ok(null);
}

/**
 * Permanently removes a cancelled bill (e.g. a trial entry). Only cancelled bills can be deleted —
 * real bills are cancelled instead so the numbering and history stay intact.
 * If it was the latest bill, the FS- counter steps back so the number is reused.
 */
export async function deleteCancelledSale(id: number): Promise<Result<null>> {
  const user = await requireUser({ can: "delete" });
  const db = await getDb();
  const res = await db.transaction(async (tx) => {
    const [sale] = await tx.select().from(schema.sales).where(eq(schema.sales.id, id));
    if (!sale) return "Bill not found";
    if (!sale.cancelled) return "Cancel the bill first — only cancelled bills can be deleted";
    await removeCash(tx, "sale", id);
    if (sale.orderId) {
      await tx.update(schema.orders).set({ saleId: null }).where(eq(schema.orders.id, sale.orderId));
      await recalcOrder(tx, sale.orderId);
    }
    await tx.delete(schema.sales).where(eq(schema.sales.id, id)); // items cascade
    await resetCounterToMax(tx, "FS", "sales", "bill_no"); // reuse the number if nothing was billed after it
    await audit(tx, user, "delete", "sale", id, `${sale.billNo} deleted (was cancelled: ${sale.remarks ?? ""})`);
    return null;
  });
  if (res) return fail(res);
  revalidatePath("/sales");
  revalidatePath("/fabrics");
  revalidatePath("/");
  return ok(null);
}

/**
 * A website fabric order has been paid (UPI): the bill becomes "GPay/UPI". Received into the shop's account → cash book;
 * into a partner's own UPI (Settings → UPI account owner) → recorded as received by that partner (off their capital).
 */
export async function markWebOrderPaid(id: number): Promise<Result<null>> {
  const user = await requireUser({ can: "delete" });
  const db = await getDb();
  const shop = await getSetting("shop");
  const owner = shop.upiOwner?.trim() || "Business Account";
  const { partner: partners } = (await getSettings()).lists;
  const partner = owner !== "Business Account" && partners.includes(owner) ? owner : null;
  const res = await db.transaction(async (tx) => {
    const [s] = await tx.select().from(schema.sales).where(eq(schema.sales.id, id)).for("update");
    if (!s) return "Bill not found";
    if (s.cancelled) return "This order was cancelled";
    if (s.createdBy !== WEB_SELLER) return "Not a website order";
    await tx.update(schema.sales).set({ paymentMode: "GPay/UPI", partner }).where(eq(schema.sales.id, id));
    if (partner) await removeCash(tx, "sale", id);
    else
      await postCash(tx, { source: "sale", sourceId: id, date: s.date, particulars: `${s.billNo} · ${s.customerName ?? "Website"} (website)`, category: "Fabric Sale", amountIn: s.net, mode: "GPay/UPI" });
    await audit(tx, user, "update", "sale", id, `website order paid (UPI${partner ? `, received by ${partner}` : ""})`);
    return null;
  });
  if (res) return fail(res);
  revalidatePath("/web-orders");
  revalidatePath("/sales");
  revalidatePath(`/sales/${id}`);
  return ok(null);
}

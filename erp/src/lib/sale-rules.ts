import "server-only";
import { eq, inArray, isNotNull, or } from "drizzle-orm";
import { schema, type Tx } from "./db";
import { recalcOrder } from "./order-calc";
import { SUXUS, accountPartner } from "./business-account";

/**
 * Fabric bills that count as a fabric sale by themselves. A bill for stitching here is inside its order's total, unless
 * the order is a partner's own (Krishnankutty's old business) and the fabric came off a partner's capital: then the
 * order is not SUXUS money, but the fabric still is.
 */
export const countsAsSale = () => or(eq(schema.sales.stitchingHere, false), isNotNull(schema.sales.partner));

/** A bill just linked to an order of a partner's own account: SUXUS stock, so it comes off that partner's capital. */
export async function chargeLinkedBill(tx: Tx, orderId: number, saleId: number) {
  const [o] = await tx.select({ account: schema.orders.account }).from(schema.orders).where(eq(schema.orders.id, orderId));
  const partner = o ? accountPartner(o.account) : null;
  const [s] = await tx.select({ account: schema.sales.account, partner: schema.sales.partner }).from(schema.sales).where(eq(schema.sales.id, saleId));
  if (!s) return;
  // A bill moved to the partner's account as a whole stays there
  const to = partner && s.account === SUXUS ? partner : null;
  if (s.partner !== to) await tx.update(schema.sales).set({ partner: to }).where(eq(schema.sales.id, saleId));
}

/**
 * The fabric bills of orders that moved to `account`.
 * fabricFrom: the partner whose capital pays for the fabric (SUXUS stock) — null = the bill simply follows its order.
 * The account's own partner collects the whole bill from the customer, so the bill stays on the order. Another partner
 * pays only for the fabric: the bill is taken off the order, and the customer owes the stitching alone.
 */
export async function moveOrderBills(tx: Tx, orderIds: number[], account: string, fabricFrom: string | null) {
  const bills = await tx.select({ id: schema.sales.id, orderId: schema.sales.orderId, cancelled: schema.sales.cancelled }).from(schema.sales).where(inArray(schema.sales.orderId, orderIds));
  for (const b of bills) {
    if (!fabricFrom || b.cancelled) await tx.update(schema.sales).set({ account, partner: null }).where(eq(schema.sales.id, b.id));
    else if (fabricFrom === accountPartner(account)) await tx.update(schema.sales).set({ account: SUXUS, partner: fabricFrom }).where(eq(schema.sales.id, b.id));
    else {
      await tx.update(schema.sales).set({ account: SUXUS, partner: fabricFrom, orderId: null, stitchingHere: false }).where(eq(schema.sales.id, b.id));
      await tx.update(schema.orders).set({ saleId: null }).where(eq(schema.orders.saleId, b.id));
      await recalcOrder(tx, b.orderId!);
    }
  }
}

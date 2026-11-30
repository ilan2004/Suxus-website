"use server";

import { revalidatePath } from "next/cache";
import { eq, or } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { nextDocNo } from "@/lib/numbering";
import { today } from "@/lib/utils";
import { erpMeasurement, type Unit, type WebOrderItem } from "@/lib/web-order";
import { saveMeasurement } from "./measurements";
import { features } from "@/lib/db/features";
import { stitchingOrdersFor } from "@/lib/web-orders";
import { fail, ok, type Result } from "./util";

/**
 * A website order → the customer (found by phone, or new) and one measurement record per garment, in the ERP's own
 * fields. Staff then make the stitching order as usual. Can be run once per website order.
 */
export async function saveWebOrderToCustomer(id: number): Promise<Result<{ customerId: number; measurements: number }>> {
  const user = await requireUser();
  const db = await getDb();
  const [o] = await db.select().from(schema.webOrders).where(eq(schema.webOrders.id, id));
  if (!o) return fail("Order not found");
  if (o.customerId) return fail("Already saved to the customer");
  const c = schema.customers;
  let [cust] = await db.select({ id: c.id }).from(c).where(or(eq(c.phone, o.phone), eq(c.altPhone, o.phone))).limit(1);
  if (!cust) {
    const code = await nextDocNo(db, "C");
    const place = o.address.split(/[,\n]/).map((s) => s.trim()).filter(Boolean).pop() ?? null;
    [cust] = await db
      .insert(c)
      .values({ code, name: o.name, phone: o.phone, place, type: "Website", firstVisit: today(), remarks: `Website order #${o.id} · ${o.address}${o.pincode ? ` · ${o.phone.startsWith("+91") ? "PIN" : "Postal code"} ${o.pincode}` : ""}` })
      .returning({ id: c.id });
    await audit(db, user, "create", "customer", cust.id, `${o.name} (website order #${o.id})`);
  }
  let n = 0;
  // one record per garment type (two shirts in the same measurements make one record)
  const seen = new Set<string>();
  for (const it of o.items as WebOrderItem[]) {
    const m = erpMeasurement(it, o.unit as Unit);
    const key = `${m.garmentType}:${JSON.stringify(m.values)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const r = await saveMeasurement({ customerId: cust.id, date: today(), garmentType: m.garmentType, size: null, fit: m.fit, values: m.values, remarks: `${m.remarks} · website order #${o.id}`, pocket: m.pocket, pantStyle: m.pantStyle });
    if (!r.ok) return fail(`Measurement: ${r.error}`);
    n++;
  }
  await db.update(schema.webOrders).set({ customerId: cust.id, handledBy: user.name, handledAt: new Date() }).where(eq(schema.webOrders.id, id));
  await audit(db, user, "update", "web-order", id, `saved to customer ${cust.id} (${n} measurement${n === 1 ? "" : "s"})`);
  revalidatePath("/web-orders");
  revalidatePath(`/web-orders/${id}`);
  return ok({ customerId: cust.id, measurements: n });
}

/** New → confirmed (after the phone / WhatsApp call) or cancelled. */
export async function setWebOrderStatus(id: number, status: "new" | "confirmed" | "cancelled"): Promise<Result<null>> {
  const user = await requireUser();
  if (!["new", "confirmed", "cancelled"].includes(status)) return fail("Unknown status");
  // once a stitching order is made from it, the website order stays confirmed (change or cancel the stitching order instead)
  const made = status !== "confirmed" ? (await stitchingOrdersFor([id])).get(id) : undefined;
  if (made) return fail(`Stitching order ${made.orderNo} is made from this website order — it stays confirmed`);
  const db = await getDb();
  await db.update(schema.webOrders).set({ status, handledBy: user.name, handledAt: new Date() }).where(eq(schema.webOrders.id, id));
  await audit(db, user, "update", "web-order", id, status);
  revalidatePath("/web-orders");
  revalidatePath(`/web-orders/${id}`);
  return ok(null);
}

/**
 * "Create stitching order" on a CONFIRMED website order: makes sure the customer and the measurements are saved (as
 * "Save to customer & measurements" does), then the order form opens filled from the website order. Nothing is
 * made automatically — staff check and save the form. One stitching order per website order.
 */
export async function startStitchingOrder(id: number): Promise<Result<{ href: string }>> {
  await requireUser();
  if (!(await features()).webOrderLink) return fail("Update the database first (migration 0037)");
  const db = await getDb();
  const [o] = await db.select({ status: schema.webOrders.status, customerId: schema.webOrders.customerId }).from(schema.webOrders).where(eq(schema.webOrders.id, id));
  if (!o) return fail("Order not found");
  if (o.status !== "confirmed") return fail("Confirm the website order first");
  const made = (await stitchingOrdersFor([id])).get(id);
  if (made) return fail(`Stitching order ${made.orderNo} is already made from this website order`);
  if (!o.customerId) {
    const r = await saveWebOrderToCustomer(id);
    if (!r.ok) return fail(r.error);
  }
  return ok({ href: `/orders/new?web=${id}` });
}

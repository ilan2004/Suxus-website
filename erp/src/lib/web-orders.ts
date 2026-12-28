import "server-only";
import { desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "./db";
import { col, webOrdersLink } from "./db/ext";
import { features } from "./db/features";
import { COUNTRIES } from "./countries";
import type { WebOrderItem } from "./web-order";

/** The stitching order made from each website order (migration 0037; empty before it). */
export async function stitchingOrdersFor(webOrderIds: number[]) {
  if (!webOrderIds.length || !(await features()).webOrderLink) return new Map<number, { id: number; orderNo: string; status: string }>();
  const db = await getDb();
  const rows = await db
    .select({ webOrderId: col.orderWebOrder, id: schema.orders.id, orderNo: schema.orders.orderNo, status: schema.orders.status })
    .from(schema.orders)
    .where(inArray(col.orderWebOrder, webOrderIds));
  return new Map(rows.map((r) => [r.webOrderId!, { id: r.id, orderNo: r.orderNo, status: r.status }]));
}

/** The country of a website order: as saved (0037), else worked out from the phone's dialling code (older orders). */
async function countryOfWebOrder(id: number, phone: string) {
  if ((await features()).webOrderLink) {
    const db = await getDb();
    const [c] = await db.select({ iso: webOrdersLink.countryIso, name: webOrdersLink.countryName, dial: webOrdersLink.countryDial }).from(webOrdersLink).where(eq(webOrdersLink.id, id));
    if (c?.iso) return { iso: c.iso, name: c.name ?? c.iso, dial: c.dial, saved: true };
  }
  const byPhone = [...COUNTRIES].sort((a, b) => b.dial.length - a.dial.length).find((c) => c.dial && phone.startsWith(`+${c.dial}`));
  return byPhone ? { iso: byPhone.iso, name: byPhone.name, dial: `+${byPhone.dial}`, saved: false } : null;
}

/** Website orders, newest first (the list page). */
export async function webOrderList() {
  const db = await getDb();
  const rows = await db
    .select({ id: schema.webOrders.id, createdAt: schema.webOrders.createdAt, name: schema.webOrders.name, phone: schema.webOrders.phone, pincode: schema.webOrders.pincode, items: schema.webOrders.items, status: schema.webOrders.status, customerId: schema.webOrders.customerId })
    .from(schema.webOrders)
    .orderBy(desc(schema.webOrders.id))
    .limit(300);
  const links = await stitchingOrdersFor(rows.map((r) => r.id));
  return rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt).toISOString(), items: r.items as WebOrderItem[], stitchingOrder: links.get(r.id) ?? null }));
}
export type WebOrderRow = Awaited<ReturnType<typeof webOrderList>>[number];

/** One website order with the fabrics' names and photos. */
export async function webOrder(id: number) {
  const db = await getDb();
  const [o] = await db.select().from(schema.webOrders).where(eq(schema.webOrders.id, id));
  if (!o) return null;
  const items = o.items as WebOrderItem[];
  const codes = [...new Set(items.map((i) => i.fabricCode))];
  const fabrics = codes.length
    ? await db
        .select({ id: schema.fabrics.id, code: schema.fabrics.code, brand: schema.fabrics.brand, shade: schema.fabrics.shade, saleRate: schema.fabrics.saleRate, unit: schema.fabrics.unit, thumbUrls: schema.fabrics.thumbUrls, photoUrls: schema.fabrics.photoUrls })
        .from(schema.fabrics)
        .where(inArray(schema.fabrics.code, codes))
    : [];
  const byCode = Object.fromEntries(fabrics.map((f) => [f.code, { id: f.id, name: [f.brand, f.shade].filter(Boolean).join(" · "), rate: Number(f.saleRate ?? 0), unit: f.unit, thumb: (f.thumbUrls as string[] | null)?.[0] ?? (f.photoUrls as string[] | null)?.[0] ?? null }]));
  const customer = o.customerId ? (await db.select({ id: schema.customers.id, code: schema.customers.code, name: schema.customers.name }).from(schema.customers).where(eq(schema.customers.id, o.customerId)))[0] ?? null : null;
  const stitchingOrder = (await stitchingOrdersFor([o.id])).get(o.id) ?? null;
  const country = await countryOfWebOrder(o.id, o.phone);
  return { ...o, createdAt: new Date(o.createdAt).toISOString(), handledAt: o.handledAt ? new Date(o.handledAt).toISOString() : null, items, fabrics: byCode, customer, stitchingOrder, country };
}
export type WebOrderFull = NonNullable<Awaited<ReturnType<typeof webOrder>>>;

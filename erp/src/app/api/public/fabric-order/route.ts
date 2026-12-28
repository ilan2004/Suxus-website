import { NextResponse } from "next/server";
import { and, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type Tx } from "@/lib/db";
import { toIntlPhone } from "@/lib/phone";
import { getSetting } from "@/lib/settings";
import { nextFreeDocNo } from "@/lib/numbering";
import { pieceFabrics, todayStartIST, tryonFabrics } from "@/lib/tryon";
import QRCode from "qrcode";
import { deliveryFor, upiLink, WEB_SELLER } from "@/lib/web-shop";
import { round2 } from "@/lib/utils";

export const dynamic = "force-dynamic";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });

/** Website fabric orders per phone number per day (a script cannot flood the shop with bills). */
const PER_PHONE_PER_DAY = 5;

const Order = z.object({
  name: z.string().trim().min(2).max(80),
  phone: z.string().trim().min(8).max(18),
  address: z.string().trim().min(10).max(400),
  pincode: z.string().trim().regex(/^\d{6}$/),
  note: z.string().trim().max(300).optional(),
  items: z
    .array(z.object({ code: z.string().trim().min(1).max(40), qty: z.number().finite().positive().max(100) }))
    .min(1)
    .max(20),
  /** honeypot — a hidden field people never fill */
  website: z.string().max(0).optional(),
});

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

/**
 * A fabric order from suxus.shop (no stitching): becomes a fabric bill "Credit (Due)" entered by "Website" — the stock
 * is taken at once, the owner confirms on WhatsApp, marks it paid (Website Orders) or cancels it (stock comes back).
 * Prices, stock and the delivery charge come from the ERP, never from the website.
 */
export async function POST(req: Request) {
  const parsed = Order.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, error: "invalid", detail: parsed.error.issues.slice(0, 3).map((i) => i.path.join(".")) }, 400);
  const o = parsed.data;
  if (o.website) return json({ ok: true, billNo: "—" }); // a bot: pretend it worked
  const phone = toIntlPhone(o.phone);
  if (!phone || !/^\+91[6-9]\d{9}$/.test(phone)) return json({ ok: false, error: "phone" }, 400);

  // what may be ordered: cloth in stock, by the metre or in whole pieces (same lists as the website shows)
  const list = new Map([...(await tryonFabrics()), ...(await pieceFabrics())].map((f) => [f.code, f]));
  const seen = new Set<string>();
  for (const [i, it] of o.items.entries()) {
    const f = list.get(it.code);
    if (!f || seen.has(it.code)) return json({ ok: false, error: "fabric", item: i }, 400);
    seen.add(it.code);
    if (f.unit === "piece" ? !Number.isInteger(it.qty) : it.qty < 1 || Math.abs(Math.round(it.qty * 10) - it.qty * 10) > 1e-6) return json({ ok: false, error: "qty", item: i }, 400);
  }

  const db = await getDb();
  const [n] = await db
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(schema.sales)
    .where(and(eq(schema.sales.createdBy, WEB_SELLER), eq(schema.sales.phone, phone), gte(schema.sales.createdAt, todayStartIST())));
  if (n.n >= PER_PHONE_PER_DAY) return json({ ok: false, error: "limit" }, 429);

  const shop = await getSetting("shop");
  const res = await db
    .transaction(async (tx: Tx) => {
      const lines: { fabricId: number | null; description: string; metres: number; rate: number }[] = [];
      for (const [i, it] of o.items.entries()) {
        const f = list.get(it.code)!;
        // lock the fabric, then check what is left now (two customers cannot take the last piece)
        const [row] = await tx.select({ id: schema.fabrics.id, rate: schema.fabrics.saleRate, purchaseMtr: schema.fabrics.purchaseMtr }).from(schema.fabrics).where(eq(schema.fabrics.id, f.id)).for("update");
        const [s] = await tx
          .select({ sold: sql<number>`coalesce(sum(${schema.saleItems.metres}), 0)`.mapWith(Number) })
          .from(schema.saleItems)
          .innerJoin(schema.sales, eq(schema.sales.id, schema.saleItems.saleId))
          .where(and(eq(schema.saleItems.fabricId, f.id), eq(schema.sales.cancelled, false)));
        const left = round2(Number(row.purchaseMtr) - s.sold);
        if (it.qty > left + 0.001) throw Object.assign(new Error("stock"), { item: i, left });
        const desc = [f.name, f.unit === "piece" && f.pieceMtr ? `(${f.pieceMtr} m)` : null].filter(Boolean).join(" ");
        lines.push({ fabricId: f.id, description: `${f.code} ${desc}`.slice(0, 200), metres: it.qty, rate: round2(Number(row.rate)) });
      }
      const subtotal = round2(lines.reduce((a, l) => a + l.metres * l.rate, 0));
      const d = deliveryFor(o.pincode, subtotal, shop);
      if (d.charge > 0) lines.push({ fabricId: null, description: `Delivery — ${d.label}`, metres: 1, rate: d.charge });
      const net = round2(subtotal + d.charge);
      const billNo = await nextFreeDocNo(tx, "FS", "sales", "bill_no");
      const [sale] = await tx
        .insert(schema.sales)
        .values({
          billNo,
          createdBy: WEB_SELLER,
          date: new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10),
          customerName: o.name,
          phone,
          subtotal: net,
          discount: 0,
          net,
          paymentMode: "Credit (Due)",
          remarks: `Website order · deliver to ${o.name}, ${o.address.replace(/\s+/g, " ")}, PIN ${o.pincode}${o.note ? ` · note: ${o.note}` : ""}`.slice(0, 900),
        })
        .returning({ id: schema.sales.id });
      await tx.insert(schema.saleItems).values(lines.map((l) => ({ ...l, amount: round2(l.metres * l.rate), saleId: sale.id })));
      return { billNo, net, subtotal, delivery: d.charge, deliveryLabel: d.label };
    })
    .catch((e: Error & { item?: number; left?: number }) => e);
  if (res instanceof Error) {
    if (res.message === "stock") return json({ ok: false, error: "stock", item: res.item, left: res.left }, 409);
    console.error("[fabric-order]", res);
    return json({ ok: false, error: "server" }, 500);
  }
  console.log(`[fabric-order] ${res.billNo} ₹${res.net} items=${o.items.map((i) => `${i.code}x${i.qty}`).join(",")}`);
  // pay straight away: the UPI link and its QR code (the website shows a button on phones, the QR on computers)
  const link = shop.upiId ? upiLink(shop.upiId, shop.name || "SUXUS", res.net, res.billNo) : null;
  const qr = link ? await QRCode.toString(link, { type: "svg", margin: 1, width: 240, errorCorrectionLevel: "M" }).catch(() => null) : null;
  return json({ ok: true, ...res, upi: shop.upiId || null, upiLink: link, qr });
}

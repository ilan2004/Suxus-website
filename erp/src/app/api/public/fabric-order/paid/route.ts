import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { toIntlPhone } from "@/lib/phone";
import { SAYS_PAID, WEB_SELLER } from "@/lib/web-shop";

export const dynamic = "force-dynamic";

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" };
const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { ...CORS, "Cache-Control": "no-store" } });

const Paid = z.object({
  billNo: z.string().trim().regex(/^[A-Z]{1,6}-\d{1,8}$/),
  phone: z.string().trim().min(8).max(18),
  /** the UPI reference (or its last digits), if the customer gives it */
  ref: z.string().trim().regex(/^[0-9A-Za-z]{0,24}$/).optional(),
});

export function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS });
}

/**
 * "I have paid" from the website: notes it on the website bill (the bill number and the phone it was ordered with
 * must match). Nothing is marked paid here — the owner checks the UPI app and taps Paid in Website Orders.
 */
export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  const p = Paid.safeParse(body);
  if (!p.success) return json({ ok: false, error: "invalid" }, 400);
  const phone = toIntlPhone(p.data.phone);
  const db = await getDb();
  const [s] = await db
    .select({ id: schema.sales.id, phone: schema.sales.phone, remarks: schema.sales.remarks, mode: schema.sales.paymentMode, cancelled: schema.sales.cancelled })
    .from(schema.sales)
    .where(and(eq(schema.sales.billNo, p.data.billNo), eq(schema.sales.createdBy, WEB_SELLER)));
  if (!s || !phone || s.phone !== phone) return json({ ok: false, error: "notfound" }, 404);
  if (s.cancelled) return json({ ok: false, error: "cancelled" }, 409);
  if (s.mode !== "Credit (Due)" || (s.remarks ?? "").includes(SAYS_PAID)) return json({ ok: true });
  const at = new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(11, 16);
  const note = ` · ${SAYS_PAID}${p.data.ref ? ` · UPI ref ${p.data.ref}` : ""} (${at})`;
  await db.update(schema.sales).set({ remarks: `${s.remarks ?? ""}${note}`.slice(0, 1000), updatedAt: new Date() }).where(eq(schema.sales.id, s.id));
  console.log(`[fabric-order] ${p.data.billNo} customer says paid${p.data.ref ? ` ref ${p.data.ref}` : ""}`);
  return json({ ok: true });
}

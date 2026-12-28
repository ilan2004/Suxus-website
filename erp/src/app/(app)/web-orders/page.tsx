import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { features } from "@/lib/db/features";
import { webOrderList } from "@/lib/web-orders";
import { formatPhone } from "@/lib/phone";
import { PageHeader } from "@/components/app/page-header";
import { cn } from "@/lib/utils";
import { desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { getSetting } from "@/lib/settings";
import { WEB_SELLER } from "@/lib/web-shop";
import { FabricOrders, type FabricOrder } from "./fabric-orders";

export const metadata = { title: "Website orders" };

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });
const STATUS: Record<string, { en: string; cls: string }> = {
  new: { en: "New", cls: "bg-primary text-primary-foreground" },
  confirmed: { en: "Confirmed", cls: "bg-success/15 text-success" },
  cancelled: { en: "Cancelled", cls: "bg-muted text-muted-foreground" },
};

/** Orders placed on suxus.shop/order: shirt / pant in our fabric, the customer's own garment measurements, courier. */
export default async function WebOrdersPage() {
  await requireUser();
  const rows = (await features()).webOrders ? await webOrderList() : [];
  const fresh = rows.filter((r) => r.status === "new").length;
  // fabric orders from the website cart: fabric bills entered by "Website"
  const db = await getDb();
  const S = schema;
  const bills = await db.select().from(S.sales).where(eq(S.sales.createdBy, WEB_SELLER)).orderBy(desc(S.sales.id)).limit(100);
  const items = bills.length
    ? await db
        .select({ saleId: S.saleItems.saleId, description: S.saleItems.description, metres: S.saleItems.metres, rate: S.saleItems.rate, unit: S.fabrics.unit, fabricId: S.saleItems.fabricId })
        .from(S.saleItems)
        .leftJoin(S.fabrics, eq(S.fabrics.id, S.saleItems.fabricId))
        .where(inArray(S.saleItems.saleId, bills.map((b) => b.id)))
    : [];
  const shop = await getSetting("shop");
  const fabricOrders: FabricOrder[] = bills.map((b) => ({
    id: b.id,
    billNo: b.billNo,
    date: b.date,
    name: b.customerName,
    phone: b.phone,
    net: b.net,
    paymentMode: b.paymentMode,
    partner: b.partner ?? null,
    cancelled: b.cancelled,
    remarks: b.remarks,
    items: items
      .filter((i) => i.saleId === b.id)
      .map((i) => ({ description: i.description, metres: i.metres, rate: i.rate, piece: i.unit === "piece", delivery: !i.fabricId && i.description.startsWith("Delivery") })),
  }));
  return (
    <>
      <PageHeader title="Website orders" ml="വെബ്സൈറ്റ് ഓർഡർ" description={`Orders from suxus.shop — call or WhatsApp to confirm, then send by courier. ${fresh} new.`} />
      <FabricOrders orders={fabricOrders} shopName={shop.name} upiId={shop.upiId ?? ""} upiOwner={shop.upiOwner ?? ""} />
      <h2 className="mb-2 font-display text-lg font-semibold">
        Stitching orders <span className="ml text-sm">തയ്യൽ ഓർഡർ</span>
      </h2>
      {rows.length === 0 ? (
        <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">No website orders yet.</p>
      ) : (
        <div className="grid gap-2" data-testid="web-orders">
          {rows.map((r) => (
            <Link key={r.id} href={`/web-orders/${r.id}`} className={cn("flex flex-wrap items-center gap-x-4 gap-y-1 rounded-xl border bg-card p-3 hover:bg-accent", r.status === "cancelled" && "opacity-60")}>
              <span className="font-mono text-sm text-muted-foreground">#{r.id}</span>
              <span className="min-w-0 flex-1">
                <b>{r.name}</b> <span className="tabular-nums text-muted-foreground">{formatPhone(r.phone)}</span>
                <span className="block truncate text-sm">
                  {r.items.map((i) => `${i.qty > 1 ? `${i.qty} × ` : ""}${i.garment}${i.garment === "Shirt" ? ` (${i.sleeve} sleeve)` : ` (${i.model})`} ${i.fabricCode}${i.metres ? ` ${i.metres} m` : ""}`).join(" · ")}
                </span>
              </span>
              <span className="text-xs text-muted-foreground">
                {when(r.createdAt)}
                {r.pincode ? ` · ${r.phone.startsWith("+91") ? "PIN" : "Postal"} ${r.pincode}` : ""}
                {!r.phone.startsWith("+91") && ` · ${r.phone.slice(0, 4)}`}
              </span>
              {r.stitchingOrder && (
                <span className="rounded-full border px-2.5 py-0.5 font-mono text-xs" data-testid="list-linked-order">
                  {r.stitchingOrder.orderNo}
                </span>
              )}
              <span className={cn("rounded-full px-2.5 py-0.5 text-xs font-medium", STATUS[r.status]?.cls)}>{STATUS[r.status]?.en ?? r.status}</span>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

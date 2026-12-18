import { notFound } from "next/navigation";
import { asc, sql } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getDb, schema } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { fabricsWithStock } from "@/lib/queries";
import { PageHeader } from "@/components/app/page-header";
import { ScanBillView } from "./scan-view";

export const metadata = { title: "Scan bill" };

/** Purchases → Scan bill (Owner / Partner): read a supplier bill with AI, review beside the photo, then save. */
export default async function ScanBillPage() {
  const session = await requireUser();
  if (!can(session.role, "delete")) notFound();
  const db = await getDb();
  const start = new Date();
  start.setUTCDate(1);
  start.setUTCHours(0, 0, 0, 0);
  const [suppliers, fabrics, settings, [month]] = await Promise.all([
    db.select({ id: schema.suppliers.id, name: schema.suppliers.name, gstNo: schema.suppliers.gstNo, place: schema.suppliers.place }).from(schema.suppliers).orderBy(asc(schema.suppliers.name)),
    fabricsWithStock(),
    getSettings(),
    db
      .select({ usd: sql<number>`coalesce(sum(${schema.billScans.costUsd}), 0)`.mapWith(Number), n: sql<number>`count(*)`.mapWith(Number) })
      .from(schema.billScans)
      .where(sql`${schema.billScans.createdAt} >= ${start.toISOString()}`),
  ]);
  return (
    <>
      <PageHeader title="Scan bill" ml="ബിൽ സ്കാൻ" description="Photo or PDF of a supplier bill → check every figure beside the photo → save the purchase and the stock together." />
      <ScanBillView
        suppliers={suppliers}
        fabrics={fabrics
          .filter((f) => f.active)
          .map((f) => ({ id: f.id, code: f.code, brand: f.brand, shade: f.shade, unit: f.unit, barcode: f.barcode, balance: f.balanceMtr, saleRate: f.saleRate }))}
        compositions={settings.compositions.map((c) => c.name)}
        modes={settings.lists.paymentMode.filter((m) => m !== "Credit (Due)")}
        month={{ usd: month?.usd ?? 0, scans: month?.n ?? 0 }}
      />
    </>
  );
}

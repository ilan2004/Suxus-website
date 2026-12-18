import { notFound } from "next/navigation";
import { asc } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getDb, schema } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { fabricsWithStock } from "@/lib/queries";
import { loadScannedBill } from "@/lib/actions/bill-scan";
import { PageHeader } from "@/components/app/page-header";
import { ScanBillView } from "../../scan/scan-view";

export const metadata = { title: "Edit bill" };

/** A bill saved with Scan bill, opened again beside its photo to correct it (Owner / Partner). */
export default async function EditScannedBillPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireUser();
  if (!can(session.role, "delete")) notFound();
  const bill = await loadScannedBill(Number((await params).id));
  if (!bill) notFound();
  const db = await getDb();
  const [suppliers, fabrics, settings] = await Promise.all([
    db.select({ id: schema.suppliers.id, name: schema.suppliers.name, gstNo: schema.suppliers.gstNo, place: schema.suppliers.place }).from(schema.suppliers).orderBy(asc(schema.suppliers.name)),
    fabricsWithStock(),
    getSettings(),
  ]);
  const used = new Set(bill.lines.flatMap((l) => l.parts.map((p) => p.fabricId)));
  return (
    <>
      <PageHeader title={`Edit bill ${bill.billNo ?? ""}`.trim()} ml="ബിൽ തിരുത്തുക" description="Correct any figure or line. Stock follows the change for each item; what is already sold stays sold." />
      <ScanBillView
        suppliers={suppliers}
        fabrics={fabrics
          .filter((f) => f.active || used.has(f.id))
          .map((f) => ({ id: f.id, code: f.code, brand: f.brand, shade: f.shade, unit: f.unit, barcode: f.barcode, balance: f.balanceMtr, saleRate: f.saleRate }))}
        compositions={settings.compositions.map((c) => c.name)}
        modes={settings.lists.paymentMode.filter((m) => m !== "Credit (Due)")}
        month={{ usd: 0, scans: 0 }}
        edit={bill}
      />
    </>
  );
}

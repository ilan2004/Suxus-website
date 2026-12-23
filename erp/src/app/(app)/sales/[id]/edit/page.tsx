import { notFound, redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { getSettings } from "@/lib/settings";
import { customerOptions, fabricsWithStock, getSaleFull, staffOptions } from "@/lib/queries";
import { PageHeader } from "@/components/app/page-header";
import { PosForm } from "../../new/pos-form";

export const metadata = { title: "Edit fabric bill" };

/** Correct a saved bill (metres, rate, fabric, discount, payment mode, customer, date). The bill number stays. */
export default async function EditSalePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireUser();
  const id = Number((await params).id);
  if (!can(session.role, "delete")) redirect(`/sales/${id}`);
  const sale = await getSaleFull(id);
  if (!sale) notFound();
  if (sale.cancelled) redirect(`/sales/${id}`);
  const [fabrics, customers, staff, settings] = await Promise.all([fabricsWithStock(), customerOptions(), staffOptions(), getSettings()]);
  // This bill's own metres go back into the balance shown, so "Available" is what the bill can use
  const mine = new Map<number, number>();
  for (const i of sale.items) if (i.fabricId) mine.set(i.fabricId, (mine.get(i.fabricId) ?? 0) + i.metres);
  const onBill = new Set(mine.keys());
  return (
    <>
      <PageHeader title={`Edit bill ${sale.billNo}`} ml="ബിൽ തിരുത്തുക" description="The bill number stays. Stock, cash book and a linked order follow the new figures." />
      <PosForm
        fabrics={fabrics
          .filter((f) => f.active || onBill.has(f.id))
          .map((f) => ({ id: f.id, code: f.code, barcode: f.barcode, brand: f.brand, shade: f.shade, type: f.type, saleRate: f.saleRate, balanceMtr: Math.round((f.balanceMtr + (mine.get(f.id) ?? 0)) * 100) / 100, unit: f.unit, mrp: f.mrp, familyPrice: f.familyPrice, pieceMtr: f.pieceMtr }))}
        customers={customers}
        staff={staff.map((s) => ({ id: s.id, name: s.name }))}
        paymentModes={settings.lists.paymentMode}
        customerTypes={settings.lists.customerType}
        partners={can(session.role, "delete") ? settings.lists.partner.filter((p) => p !== "Business Account") : []}
        currentUserId={session.id}
        initialCustomerId={sale.customerId}
        orderId={sale.orderId}
        edit={{
          id: sale.id,
          billNo: sale.billNo,
          date: sale.date,
          customerId: sale.customerId,
          customerName: sale.customerName,
          phone: sale.phone,
          discount: sale.discount,
          paymentMode: sale.paymentMode,
          soldById: sale.soldById,
          stitchingHere: sale.stitchingHere,
          remarks: sale.remarks,
          partner: sale.partner,
          lines: sale.items.map((i) => ({ fabricId: i.fabricId, code: fabrics.find((f) => f.id === i.fabricId)?.code ?? "", description: i.description, metres: i.metres, rate: i.rate })),
        }}
      />
    </>
  );
}

import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { corporateOrder, embroideryBatches, fabricOptions } from "@/lib/corporate-queries";
import { PageHeader } from "@/components/app/page-header";
import { CorporateForm } from "../../corporate-form";
import { NotYet } from "../../not-yet";

export const metadata = { title: "Edit corporate order" };

export default async function EditCorporate({ params }: { params: Promise<{ id: string }> }) {
  await requireUser();
  const d = await corporateOrder(Number((await params).id));
  if (d === null) return <NotYet />;
  if (!d) notFound();
  const o = d.order;
  const batches = (await embroideryBatches()) ?? [];
  return (
    <>
      <PageHeader title={`Edit ${o.orderNo}`} ml="ഓർഡർ മാറ്റുക" description="Garments already cut keep the fabric they were cut from." />
      <CorporateForm
        fabrics={await fabricOptions()}
        staffCount={d.staff.length}
        designs={[...new Set(batches.map((b) => b.designCode))]}
        initial={{
          id: o.id,
          date: o.date,
          companyName: o.companyName,
          clientBrand: o.clientBrand,
          contactPerson: o.contactPerson,
          contactPhone: o.contactPhone,
          billingAddress: o.billingAddress,
          gstin: o.gstin,
          item: o.item,
          rate: o.rate,
          fabricId: o.fabricId,
          metresPerPiece: o.metresPerPiece,
          embroideryCode: o.embroideryCode,
          logoRate: o.logoRate,
          discountType: o.discountType === "percent" ? "percent" : "amount",
          discountValue: o.discountValue,
          deliveryDate: o.deliveryDate,
          remarks: o.remarks,
        }}
      />
    </>
  );
}

import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { corporateOrder, staffMeasurements } from "@/lib/corporate-queries";
import { customerOptions } from "@/lib/queries";
import { getSettings } from "@/lib/settings";
import { CorporateView } from "./corporate-view";
import { NotYet } from "../not-yet";

export const metadata = { title: "Corporate order" };

export default async function CorporateOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireUser();
  const d = await corporateOrder(Number((await params).id));
  if (d === null) return <NotYet />;
  if (!d) notFound();
  const s = await getSettings();
  const measurements = await staffMeasurements(d.staff.map((r) => r.wearerId ?? 0));
  return (
    <CorporateView
      data={d}
      measurements={measurements}
      customers={(await customerOptions()).filter((c) => c.id !== d.order.customerId).map((c) => ({ id: c.id, code: c.code, name: c.name, phone: c.phone, place: c.place }))}
      modes={s.lists.paymentMode}
      customerTypes={s.lists.customerType}
      fits={s.lists.fit}
      isPartner={can(session.role, "delete")}
    />
  );
}

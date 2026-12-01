import { notFound } from "next/navigation";
import { can } from "@/lib/permissions";
import { requireUser } from "@/lib/auth";
import { getBulkFull } from "@/lib/queries";
import { getSettings } from "@/lib/settings";
import { requestsFor } from "@/lib/procurement";
import { LinkedProcurement } from "../../procurement/linked";
import { BulkView } from "./bulk-view";

export default async function BulkOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireUser();
  const o = await getBulkFull(Number((await params).id));
  if (!o) notFound();
  const s = await getSettings();
  const procurement = await requestsFor({ bulkOrderId: o.id });
  return (
    <>
      <BulkView order={o} statuses={s.lists.status} modes={s.lists.paymentMode} shopName={s.shop.name} isPartner={can(session.role, "delete")} />
      {procurement && <div className="mt-4"><LinkedProcurement rows={procurement} askHref={`/procurement/new?bo=${o.id}`} /></div>}
    </>
  );
}

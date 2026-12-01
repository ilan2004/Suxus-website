import { eq } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { features } from "@/lib/db/features";
import { getDb, schema } from "@/lib/db";
import { mediaUrl } from "@/lib/catalogue";
import { PageHeader } from "@/components/app/page-header";
import { NewRequestForm } from "./form";

export const metadata = { title: "Ask a supplier" };

/** New request: a fabric from a supplier catalogue (or typed), how many metres, and which customer order it is for. */
export default async function NewRequestPage({ searchParams }: { searchParams: Promise<{ item?: string; order?: string; web?: string; bo?: string }> }) {
  await requireUser();
  const sp = await searchParams;
  const feat = await features();
  if (!feat.procurement) return <p className="rounded-xl border bg-card p-6 text-sm">Procurement is not in the database yet (migration 0040).</p>;
  const db = await getDb();
  const suppliers = await db.select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers).orderBy(schema.suppliers.name);
  let item = null;
  if (sp.item && feat.catalogue) {
    const [r] = await db
      .select({ id: schema.catalogueItems.id, code: schema.catalogueItems.printedIdentifier, collection: schema.catalogueItems.collectionName, thumbKey: schema.catalogueItems.thumbKey, type: schema.catalogueItems.identifierType, versionId: schema.catalogueVersions.id, brandName: schema.catalogueVersions.brandName, catalogueName: schema.catalogueVersions.catalogueName, assignment: schema.catalogueVersions.supplierAssignment, supplierId: schema.catalogueVersions.supplierId, supplierMasterName: schema.suppliers.name, sourcePdf: schema.catalogueVersions.sourcePdf, page: schema.catalogueItems.sourcePage })
      .from(schema.catalogueItems)
      .innerJoin(schema.catalogueVersions, eq(schema.catalogueVersions.id, schema.catalogueItems.versionId))
      .leftJoin(schema.suppliers, eq(schema.suppliers.id, schema.catalogueVersions.supplierId))
      .where(eq(schema.catalogueItems.id, Number(sp.item)));
    if (r) item = { ...r, thumb: mediaUrl(r.thumbKey) };
  }
  const bulkOrders = await db.select({ id: schema.bulkOrders.id, orderNo: schema.bulkOrders.orderNo, institution: schema.bulkOrders.institution }).from(schema.bulkOrders).orderBy(schema.bulkOrders.id);
  let forOrder = null;
  if (sp.order) {
    const [o] = await db.select({ id: schema.orders.id, orderNo: schema.orders.orderNo, customerName: schema.orders.customerName }).from(schema.orders).where(eq(schema.orders.id, Number(sp.order)));
    if (o) forOrder = { kind: "order" as const, id: o.id, label: `${o.orderNo} · ${o.customerName ?? ""}` };
  } else if (sp.bo) {
    const [b] = await db.select({ id: schema.bulkOrders.id, orderNo: schema.bulkOrders.orderNo, institution: schema.bulkOrders.institution }).from(schema.bulkOrders).where(eq(schema.bulkOrders.id, Number(sp.bo)));
    if (b) forOrder = { kind: "bulk" as const, id: b.id, label: `${b.institution} — ${b.orderNo}` };
  } else if (sp.web) {
    const [w] = await db.select({ id: schema.webOrders.id, name: schema.webOrders.name }).from(schema.webOrders).where(eq(schema.webOrders.id, Number(sp.web)));
    if (w) forOrder = { kind: "web" as const, id: w.id, label: `Website order #${w.id} · ${w.name}` };
  }
  return (
    <>
      <PageHeader title="Ask a supplier" ml="സപ്ലയറോട് ചോദിക്കുക" description="Choose the fabric from a supplier catalogue, say how many metres, and which order it is for. Then call / WhatsApp the supplier and write down the answer." />
      <NewRequestForm suppliers={suppliers} item={item} forOrder={forOrder} bulkOrders={bulkOrders} catalogueOn={feat.catalogue} />
    </>
  );
}

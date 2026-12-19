import { asc } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { getSettings } from "@/lib/settings";
import { fabricsWithStock } from "@/lib/queries";
import { PageHeader } from "@/components/app/page-header";
import { PriceListView } from "./price-list-view";

export const metadata = { title: "Price list" };

export default async function PriceListPage() {
  await requireUser({ can: "money" });
  const db = await getDb();
  const [fabrics, settings, suppliers] = await Promise.all([
    fabricsWithStock(),
    getSettings(),
    db.select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers).orderBy(asc(schema.suppliers.name)),
  ]);
  return (
    <>
      <PageHeader
        title="Price list → Family price"
        ml="കുടുംബ വില ലിസ്റ്റ്"
        description="Paste a price list (one item per line). Each line is matched to an item; check the preview, then Apply. Only the family price and the category change — the sale rate, MRP and stock stay as they are."
      />
      <PriceListView
        items={fabrics
          .filter((f) => f.active)
          .map((f) => ({ id: f.id, code: f.code, brand: f.brand, type: f.type, shade: f.shade, unit: f.unit, supplierId: f.supplierId, composition: f.composition, saleRate: f.saleRate, familyPrice: f.familyPrice, balance: f.balanceMtr }))}
        categories={settings.compositions.map((c) => c.name)}
        suppliers={suppliers}
      />
    </>
  );
}

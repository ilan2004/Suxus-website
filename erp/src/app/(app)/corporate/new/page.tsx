import { requireUser } from "@/lib/auth";
import { embroideryBatches, fabricOptions } from "@/lib/corporate-queries";
import { PageHeader } from "@/components/app/page-header";
import { CorporateForm } from "../corporate-form";
import { NotYet } from "../not-yet";

export const metadata = { title: "New corporate order" };

export default async function NewCorporate() {
  await requireUser();
  const batches = await embroideryBatches();
  if (!batches) return <NotYet />;
  return (
    <>
      <PageHeader title="New corporate order" ml="പുതിയ കോർപ്പറേറ്റ് ഓർഡർ" description="Staff are added on the order page as they come in to be measured." />
      <CorporateForm fabrics={await fabricOptions()} designs={[...new Set(batches.map((b) => b.designCode))]} />
    </>
  );
}

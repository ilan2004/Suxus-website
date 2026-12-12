import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { embroideryBatches } from "@/lib/corporate-queries";
import { PageHeader } from "@/components/app/page-header";
import { NotYet } from "../not-yet";
import { EmbroideryView } from "./embroidery-view";

export const metadata = { title: "Embroidered pieces" };

export default async function EmbroideryPage() {
  const session = await requireUser();
  const rows = await embroideryBatches();
  if (!rows) return <NotYet />;
  return (
    <>
      <PageHeader
        title="Embroidered pieces"
        ml="എംബ്രോയ്ഡറി പീസുകൾ"
        description="Logo pocket pieces embroidered in batches and kept in stock. One piece is used when a staff garment is cut."
      />
      <EmbroideryView rows={rows} isPartner={can(session.role, "delete")} />
    </>
  );
}

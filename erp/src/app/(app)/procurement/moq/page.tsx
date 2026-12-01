import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { features } from "@/lib/db/features";
import { getDb, schema } from "@/lib/db";
import { PageHeader } from "@/components/app/page-header";
import { moqRuleList, supplierCatalogues } from "@/lib/procurement";
import { NoStockNote, ProcurementNav } from "../ui";
import { RuleEditor } from "./rule-editor";

export const metadata = { title: "MOQ rules" };

/** Each supplier's real minimum order. No rule = "MOQ Not Set" — nothing is invented. Only the owner edits; everyone can read. */
export default async function MoqPage() {
  const session = await requireUser();
  if (!(await features()).procurement) notFound();
  const db = await getDb();
  const [rules, suppliers, catalogues] = await Promise.all([moqRuleList(), db.select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers).orderBy(schema.suppliers.name), supplierCatalogues()]);
  return (
    <>
      <PageHeader title="MOQ rules" ml="മിനിമം ഓർഡർ നിബന്ധനകൾ" description="The supplier's real minimum order, per supplier / brand / catalogue / quality / shade. Counted inside ONE school Bulk Order only — never across schools or orders. No rule = MOQ Not Set." />
      <div className="grid gap-3">
        <ProcurementNav active="moq" />
        <RuleEditor
          isOwner={session.role === "owner"}
          rules={rules.map((r) => ({ ...r, updatedAt: r.updatedAt ? new Date(r.updatedAt).toISOString() : null }))}
          suppliers={suppliers}
          catalogues={catalogues.map((c) => ({ id: c.id, supplierId: c.supplierId, label: `${c.brandName ?? c.supplierName} — ${c.catalogueName ?? c.sourcePdf.replace(/\.pdf$/i, "")}${c.label !== "Original" ? ` (${c.label})` : ""}` }))}
        />
        <NoStockNote />
      </div>
    </>
  );
}

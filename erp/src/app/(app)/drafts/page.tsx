import { asc, desc, inArray, notInArray } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { DRAFT_KINDS, draftAmount, draftTitle, type DraftKind } from "@/lib/entry-drafts";
import { draftLists, lookalikes, supplierByName, type DraftRow } from "@/lib/entry-drafts-db";
import { PageHeader } from "@/components/app/page-header";
import { DraftsView, type DraftItem } from "./drafts-view";

export const metadata = { title: "Entries to approve" };

export default async function DraftsPage() {
  await requireUser({ can: "money" });
  const db = await getDb();
  const T = schema.entryDrafts;
  const open = ["pending", "approving"];
  const [waiting, decided, lists, suppliers] = await Promise.all([
    db.select().from(T).where(inArray(T.status, open)).orderBy(asc(T.id)),
    db.select().from(T).where(notInArray(T.status, open)).orderBy(desc(T.updatedAt)).limit(20),
    draftLists(),
    db.select({ name: schema.suppliers.name }).from(schema.suppliers).orderBy(asc(schema.suppliers.name)),
  ]);
  const item = (r: DraftRow): DraftItem => {
    const kind = r.kind as DraftKind;
    return { id: r.id, kind, data: r.data, status: r.status, error: r.error, title: draftTitle(kind, r.data), amount: draftAmount(kind, r.data), app: r.appName, createdAt: r.createdAt.toISOString(), updatedAt: r.updatedAt.toISOString(), href: r.recordHref, decidedBy: r.decidedBy, warnings: [] };
  };
  const rows = await Promise.all(
    waiting.map(async (r) => {
      const it = item(r);
      const needsSupplier = it.kind !== "supplier" && it.kind !== "setup_expense";
      const [like, sup] = await Promise.all([lookalikes(it.kind, r.data, r.id), needsSupplier ? supplierByName(it.title) : null]);
      return { ...it, warnings: [...like, ...(needsSupplier && !sup ? [`Supplier "${it.title}" is not in Suppliers yet. Approve the supplier first · ആദ്യം സപ്ലയറെ approve ചെയ്യുക`] : [])] };
    }),
  );
  // the order they must be approved in: a supplier before its bill, a bill before its payment
  rows.sort((a, b) => DRAFT_KINDS.indexOf(a.kind) - DRAFT_KINDS.indexOf(b.kind) || a.id - b.id);
  return (
    <>
      <PageHeader title="Entries to approve" ml="അംഗീകരിക്കാനുള്ളവ" description="Prepared by Claude / ChatGPT. Not in any account, stock or total until you press Approve." />
      <DraftsView rows={rows} decided={decided.map(item)} lists={lists} suppliers={suppliers.map((s) => s.name)} />
    </>
  );
}

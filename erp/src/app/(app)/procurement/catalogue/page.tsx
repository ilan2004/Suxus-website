import Link from "next/link";
import { notFound } from "next/navigation";
import { and, asc, eq, ilike, or, sql } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { features } from "@/lib/db/features";
import { getDb, schema } from "@/lib/db";
import { mediaUrl } from "@/lib/catalogue";
import { PageHeader } from "@/components/app/page-header";
import { supplierCatalogues } from "@/lib/procurement";
import { NoStockNote, ProcurementNav } from "../ui";
import { SupplierLink } from "./supplier-link";

export const metadata = { title: "Supplier catalogues" };

const TYPE: Record<string, string> = { confirmed_fabric_code: "Confirmed code", pending_identifier: "Supplier to confirm", swatch_number_only: "Swatch no.", unlabelled: "Unlabelled" };

/** Supplier-wise catalogue: pick a supplier PDF, search its codes, and ask the supplier for one. */
export default async function SupplierCataloguePage({ searchParams }: { searchParams: Promise<{ version?: string; q?: string; page?: string }> }) {
  const session = await requireUser();
  const feat = await features();
  if (!feat.procurement || !feat.catalogue) notFound();
  const sp = await searchParams;
  const db = await getDb();
  const versions = await supplierCatalogues();
  const suppliers = can(session.role, "prices") ? await db.select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers).orderBy(schema.suppliers.name) : null;
  const versionId = sp.version ? Number(sp.version) : null;
  const page = Math.max(1, Number(sp.page) || 1);
  const t = schema.catalogueItems;
  const where = versionId || sp.q ? and(versionId ? eq(t.versionId, versionId) : undefined, sp.q ? or(ilike(t.printedIdentifier, `%${sp.q}%`), ilike(t.collectionName, `%${sp.q}%`)) : undefined, sql`${t.identifierType} <> 'unlabelled'`) : null;
  const items = where
    ? await db.select({ id: t.id, code: t.printedIdentifier, collection: t.collectionName, type: t.identifierType, thumbKey: t.thumbKey, page: t.sourcePage, brandName: schema.catalogueVersions.brandName, supplierName: schema.catalogueVersions.supplierName }).from(t).innerJoin(schema.catalogueVersions, eq(schema.catalogueVersions.id, t.versionId)).where(where).orderBy(asc(t.recordId)).limit(60).offset((page - 1) * 60)
    : [];
  const bySupplier = new Map<string, typeof versions>();
  for (const v of versions) { const k = v.assignment === "pending_identification" ? "Supplier not assigned — pending identification" : (v.linkedName ?? "Supplier not assigned"); bySupplier.set(k, [...(bySupplier.get(k) ?? []), v]); }
  return (
    <>
      <PageHeader title="Supplier catalogues" ml="സപ്ലയർ കാറ്റലോഗ് — കോഡ് തിരയുക" description="Every supplier's swatch catalogue. Find the code the customer wants and ask that supplier — we hold none of this in stock." />
      <div className="grid gap-3">
        <ProcurementNav active="catalogue" />
        <form className="flex flex-wrap gap-2 text-sm" action="/procurement/catalogue">
          <select name="version" defaultValue={versionId ?? ""} className="h-9 rounded-md border bg-card px-2">
            <option value="">All suppliers</option>
            {versions.map((v) => <option key={v.id} value={v.id}>{v.linkedName ?? "Supplier not assigned"} · {v.brandName ?? v.supplierName} — {v.catalogueName ?? v.sourcePdf.replace(/\.pdf$/i, "")}{v.label !== "Original" ? ` (${v.label})` : ""}</option>)}
          </select>
          <input name="q" defaultValue={sp.q ?? ""} placeholder="Fabric code / collection" className="h-9 flex-1 rounded-md border bg-card px-3" data-testid="supcat-q" />
          <button className="h-9 rounded-md border bg-card px-4">Find</button>
        </form>
        {!where ? (
          <div className="grid gap-3 md:grid-cols-2" data-testid="supplier-list">
            {[...bySupplier.entries()].map(([name, vs]) => (
              <section key={name} className="grid gap-2 rounded-xl border bg-card p-3 text-sm">
                <h2 className="font-semibold" data-testid="supplier-group">{name}</h2>
                {vs.map((v) => (
                  <div key={v.id} className="flex flex-wrap items-center gap-2 border-t pt-2">
                    <Link href={`/procurement/catalogue?version=${v.id}`} className="font-medium underline">{v.catalogueName ?? v.sourcePdf.replace(/\.pdf$/i, "")}{v.label !== "Original" ? ` (${v.label})` : ""}</Link>
                    <span className="text-xs" data-testid="brand-label">Brand: {v.brandName ?? v.supplierName}</span>
                    <span className="text-muted-foreground">{v.n} swatches{v.confirmed ? ` · ${v.confirmed} confirmed codes` : ""}</span>
                    <span className="ml-auto">{suppliers ? <SupplierLink versionId={v.id} supplierId={v.supplierId} suppliers={suppliers} /> : v.linkedName ? `Supplier: ${v.linkedName}` : null}</span>
                  </div>
                ))}
              </section>
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5" data-testid="supcat-grid">
            {items.length === 0 && <p className="text-sm text-muted-foreground">No codes found.</p>}
            {items.map((i) => (
              <article key={i.id} className="grid overflow-hidden rounded-xl border bg-card text-sm" data-testid="supcat-card">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {mediaUrl(i.thumbKey) ? <img src={mediaUrl(i.thumbKey)!} alt="" loading="lazy" className="aspect-[4/3] w-full object-cover" /> : <span className="aspect-[4/3] bg-muted" />}
                <div className="grid gap-1 p-2">
                  <b className="text-base">{i.code}</b>
                  <span className="truncate text-xs text-muted-foreground">{i.brandName ?? i.supplierName} · {i.collection} · p{i.page}</span>
                  <span className="text-[10px]">{TYPE[i.type] ?? i.type}</span>
                  <Link href={`/procurement/new?item=${i.id}`} className="mt-1 rounded-md bg-primary px-2 py-1.5 text-center text-xs font-medium text-primary-foreground" data-testid="ask-supplier">Ask supplier · സപ്ലയറോട് ചോദിക്കുക</Link>
                </div>
              </article>
            ))}
          </div>
        )}
        {where && items.length === 60 && <Link href={`/procurement/catalogue?${new URLSearchParams({ ...(versionId ? { version: String(versionId) } : {}), ...(sp.q ? { q: sp.q } : {}), page: String(page + 1) })}`} className="w-fit rounded-md border bg-card px-3 py-1.5 text-sm">Next →</Link>}
        <NoStockNote />
      </div>
    </>
  );
}

import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { features } from "@/lib/db/features";
import { PageHeader } from "@/components/app/page-header";
import { FLAG_LABEL, IDENTIFIER_LABEL, IDENTIFIER_TYPES, REVIEW_STATUSES, catalogueList, catalogueSummary, mediaConfigured, publicCatalogue, type CatalogueFilter } from "@/lib/catalogue";
import { ReviewGrid } from "./review-grid";

export const metadata = { title: "Supplier catalogue — swatch review" };

/**
 * Swatch Review: every swatch from the suppliers' catalogues, checked one by one against the original PDF page.
 * Approve / reject is the owner's. The shop website shows these swatches too (see publicCatalogue): approved ones always,
 * pending ones when the picture is a clean re-cut with no problem flag, rejected ones never.
 */
export default async function CataloguePage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const session = await requireUser({ can: "prices" });
  if (!(await features()).catalogue)
    return (
      <>
        <PageHeader title="Supplier catalogue" ml="സപ്ലയർ കാറ്റലോഗ്" />
        <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">The catalogue tables are not in the database yet (migration 0038).</p>
      </>
    );
  const sp = await searchParams;
  const f: CatalogueFilter = { version: sp.version ? Number(sp.version) : undefined, type: sp.type, status: sp.status ?? "pending", flag: sp.flag, q: sp.q, page: sp.page ? Number(sp.page) : 1 };
  if (sp.status === "all") f.status = undefined;
  const [sum, list, onSite] = await Promise.all([catalogueSummary(), catalogueList(f), publicCatalogue().then((r) => r.length)]);
  const total = Object.values(sum.status).reduce((a, b) => a + b, 0);
  const href = (p: Record<string, string | number | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ version: f.version, type: f.type, status: sp.status ?? "pending", flag: f.flag, q: f.q, ...p })) if (v != null && v !== "") q.set(k, String(v));
    return `/catalogue?${q}`;
  };
  return (
    <>
      <PageHeader
        title="Supplier catalogue — swatch review"
        ml="സ്വാച്ച് പരിശോധന"
        description="Suppliers' swatches (no stock — customers enquire, we confirm with the supplier). Check each picture against its original PDF page. These swatches are also on the shop website."
      />
      <div className="grid gap-3">
        <div className="flex flex-wrap gap-2 text-sm" data-testid="catalogue-summary">
          <Link href={href({ status: "all", page: 1 })} className="rounded-full border bg-card px-3 py-1">All {total}</Link>
          {REVIEW_STATUSES.map((s) => (
            <Link key={s} href={href({ status: s, page: 1 })} className={`rounded-full border px-3 py-1 ${(sp.status ?? "pending") === s ? "bg-primary text-primary-foreground" : "bg-card"}`} data-testid={`count-${s}`}>
              {s === "pending" ? "Pending" : s === "approved" ? "Approved" : "Rejected"} {sum.status[s] ?? 0}
            </Link>
          ))}
          <span className="rounded-full border border-dashed px-3 py-1 text-muted-foreground" data-testid="count-published">On the website: {onSite}</span>
          <span className="rounded-full border border-dashed px-3 py-1 text-muted-foreground">Labels without a swatch (kept apart): {sum.sourcePending}</span>
        </div>
        <div className="grid gap-1 rounded-xl border bg-card p-3 text-sm" data-testid="review-legend">
          <p>
            <b className="text-success">Approved</b> — always on the website · <b>Pending</b> — on the website when the picture is a clean re-cut · <b className="text-destructive">Rejected</b> — never on the website.
            {" "}A wrong picture (wrong colour, another fabric, empty slot): <b>Reject</b> it.
          </p>
          <p className="ml text-muted-foreground">
            Approved — വെബ്സൈറ്റിൽ എപ്പോഴും കാണിക്കും · Pending — നല്ല ഫോട്ടോ ആണെങ്കിൽ കാണിക്കും · Rejected — കാണിക്കില്ല. തെറ്റായ ഫോട്ടോ കണ്ടാൽ Reject ചെയ്യുക.
          </p>
        </div>
        <form className="flex flex-wrap items-end gap-2 rounded-xl border bg-card p-3 text-sm" action="/catalogue">
          <input type="hidden" name="status" value={sp.status ?? "pending"} />
          <label className="grid gap-1">
            <span className="text-xs text-muted-foreground">Catalogue</span>
            <select name="version" defaultValue={f.version ?? ""} className="h-9 rounded-md border bg-background px-2">
              <option value="">All catalogues</option>
              {sum.versions.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.sourcePdf.replace(/\.pdf$/i, "")} {v.label !== "Original" ? `(${v.label})` : ""} · {v.n}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="text-xs text-muted-foreground">Kind of code</span>
            <select name="type" defaultValue={f.type ?? ""} className="h-9 rounded-md border bg-background px-2">
              <option value="">All kinds</option>
              {IDENTIFIER_TYPES.map((t) => (
                <option key={t} value={t}>
                  {IDENTIFIER_LABEL[t].en} · {sum.type[t] ?? 0}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="text-xs text-muted-foreground">Problem</span>
            <select name="flag" defaultValue={f.flag ?? ""} className="h-9 rounded-md border bg-background px-2">
              <option value="">Any</option>
              <option value="any">Has a problem flag</option>
              {Object.entries(FLAG_LABEL).map(([k, v]) => (
                <option key={k} value={k}>
                  {v}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1">
            <span className="text-xs text-muted-foreground">Code / collection</span>
            <input name="q" defaultValue={f.q ?? ""} placeholder="V-25, 52003, Globus…" className="h-9 w-44 rounded-md border bg-background px-2" />
          </label>
          <button className="h-9 rounded-md bg-primary px-4 font-medium text-primary-foreground">Show</button>
        </form>
        {!mediaConfigured() && <p className="rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">Pictures are not connected (CATALOGUE_MEDIA_URL is not set) — codes are shown without pictures.</p>}
        <p className="text-sm text-muted-foreground" data-testid="list-total">
          {list.total} swatch{list.total === 1 ? "" : "es"} · page {list.page} of {list.pages}
        </p>
        <ReviewGrid rows={list.rows} canReview={can(session.role, "settings")} />
        {list.pages > 1 && (
          <div className="flex gap-2 text-sm">
            {list.page > 1 && <Link href={href({ page: list.page - 1 })} className="rounded-md border bg-card px-3 py-1.5">← Previous</Link>}
            {list.page < list.pages && <Link href={href({ page: list.page + 1 })} className="rounded-md border bg-card px-3 py-1.5" data-testid="next-page">Next →</Link>}
          </div>
        )}
      </div>
    </>
  );
}

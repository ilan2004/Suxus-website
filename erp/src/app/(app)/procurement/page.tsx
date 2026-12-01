import Link from "next/link";
import { Plus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { features } from "@/lib/db/features";
import { PageHeader } from "@/components/app/page-header";
import { STAGES, groupLabel, lotMoqStatus, requestList, stageCounts } from "@/lib/procurement";
import { NoStockNote, ProcurementNav, RequestCard } from "./ui";
import { OrderTogether } from "./order-together";

export const metadata = { title: "Supplier orders" };

/** Fabric we ask suppliers for: each request from "asked" to "received", newest first. */
export default async function ProcurementPage({ searchParams }: { searchParams: Promise<{ stage?: string; q?: string }> }) {
  const session = await requireUser();
  if (!(await features()).procurement)
    return (
      <>
        <PageHeader title="Supplier orders" ml="സപ്ലയർ ഓർഡർ" />
        <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">Procurement is not in the database yet (migration 0040).</p>
      </>
    );
  const sp = await searchParams;
  const [rows, counts] = await Promise.all([requestList(sp), stageCounts()]);
  const open = Object.entries(counts).filter(([k]) => k !== "cancelled" && k !== "received").reduce((a, [, n]) => a + n, 0);
  const chip = (stage: string | undefined, label: string, n: number) => (
    <Link
      key={stage ?? "open"}
      href={`/procurement?${new URLSearchParams({ ...(stage ? { stage } : {}), ...(sp.q ? { q: sp.q } : {}) })}`}
      className={`rounded-full border px-3 py-1 ${(sp.stage ?? undefined) === stage ? "bg-primary text-primary-foreground" : "bg-card"}`}
      data-testid={`chip-${stage ?? "open"}`}
    >
      {label} {n}
    </Link>
  );
  return (
    <>
      <PageHeader
        title="Supplier orders"
        ml="സപ്ലയർ ഓർഡർ — അന്വേഷണം മുതൽ തുണി കിട്ടുന്നത് വരെ"
        description="Ask the supplier → write down the answer → customer OKs the price → purchase order → fabric received."
        actions={
          <Link href="/procurement/new" className="inline-flex h-9 items-center gap-1 rounded-md bg-primary px-3 text-sm font-medium text-primary-foreground" data-testid="new-request">
            <Plus className="size-4" /> Ask a supplier
          </Link>
        }
      />
      <div className="grid gap-3">
        <ProcurementNav active="requests" />
        <div className="flex flex-wrap gap-2 text-sm">
          {chip(undefined, "Open", open)}
          {STAGES.map((s) => chip(s.key, s.en, counts[s.key] ?? 0))}
          {chip("all", "All", Object.values(counts).reduce((a, b) => a + b, 0))}
        </div>
        <form className="flex gap-2" action="/procurement">
          {sp.stage && <input type="hidden" name="stage" value={sp.stage} />}
          <input name="q" defaultValue={sp.q ?? ""} placeholder="Fabric code, supplier, customer, SO-, PR-…" className="h-9 flex-1 rounded-md border bg-card px-3 text-sm" />
          <button className="h-9 rounded-md border bg-card px-4 text-sm">Search</button>
        </form>
        {sp.stage === "approved" && can(session.role, "prices") && rows.length > 0 && <OrderTogether lotMoq={await lotMoqStatus(rows.map((r) => ({ supplierId: r.supplierId, groupKey: r.groupKey, school: r.groupKind === "bulk" })))} rows={rows.map((r) => ({ id: r.id, reqNo: r.reqNo, supplierId: r.supplierId, supplierName: r.supplierName, groupKey: r.groupKey, groupLabel: groupLabel(r), school: r.groupKind === "bulk", fabricCode: r.fabricCode, quality: r.quality, metres: Math.min(r.metres, r.availableMtr ?? r.metres), rate: r.supplierRate, leadDays: r.leadDays }))} />}
        {rows.length === 0 ? <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">Nothing here.</p> : <div className="grid gap-2" data-testid="requests">{rows.map((r) => <RequestCard key={r.id} r={r} />)}</div>}
        <NoStockNote />
      </div>
    </>
  );
}

import Link from "next/link";
import { Plus } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { features } from "@/lib/db/features";
import { PageHeader } from "@/components/app/page-header";
import { STAGES, flaggedCount, groupLabel, lotMoqStatus, requestList, stageCounts } from "@/lib/procurement";
import { NoStockNote, ProcurementNav, RequestCard } from "./ui";
import { OrderTogether } from "./order-together";

export const metadata = { title: "Supplier orders" };

/** Fabric we ask suppliers for: each request from "asked" to "received", newest first. */
export default async function ProcurementPage({ searchParams }: { searchParams: Promise<{ stage?: string; q?: string; flag?: string }> }) {
  const session = await requireUser();
  if (!(await features()).procurement)
    return (
      <>
        <PageHeader title="Supplier orders" ml="സപ്ലയർ ഓർഡർ" />
        <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">Procurement is not in the database yet (migration 0040).</p>
      </>
    );
  const sp = await searchParams;
  const [rows, counts, flagged] = await Promise.all([requestList(sp), stageCounts(), flaggedCount()]);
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
        {flagged > 0 && <Link href="/procurement?flag=1" className="rounded-xl border-2 border-destructive/70 bg-destructive/10 p-3 text-sm font-medium text-destructive" data-testid="flag-banner">⚠ {flagged} request{flagged === 1 ? "" : "s"} need attention — the supplier cut the quantity after the order, or an order is below its MOQ</Link>}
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
        {sp.stage === "approved" && can(session.role, "prices") && rows.length > 0 && <OrderTogether lotMoq={await lotMoqStatus(rows.map((r) => ({ supplierId: r.supplierId, groupKey: r.groupKey, school: r.groupKind === "bulk" })))} rows={rows.map((r) => ({ id: r.id, reqNo: r.reqNo, supplierId: r.supplierId, supplierName: r.supplierName, groupKey: r.groupKey, groupLabel: groupLabel(r), school: r.groupKind === "bulk", fabricCode: r.fabricCode, quality: r.quality, metres: Math.min(r.approvedMetres ?? r.metres, r.availableMtr ?? r.metres), rate: r.supplierRate, leadDays: r.leadDays, version: r.rowVersion }))} />}
        {rows.length === 0 ? <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">Nothing here.</p> : <div className="grid gap-2" data-testid="requests">{rows.map((r) => <RequestCard key={r.id} r={r} />)}</div>}
        <NoStockNote />
      </div>
    </>
  );
}

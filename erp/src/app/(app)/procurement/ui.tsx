import Link from "next/link";
import { cn, fmtDate } from "@/lib/utils";
import { groupLabel, stageLabel, STALE_DAYS, type RequestRow, type Stage } from "@/lib/procurement";

export const STAGE_CLS: Record<Stage, string> = {
  waiting: "bg-muted text-foreground",
  available: "bg-success/15 text-success",
  partial: "bg-warning/15 text-warning",
  not_available: "bg-destructive/10 text-destructive",
  approved: "bg-primary/15 text-primary",
  ordered: "bg-blue-500/15 text-blue-700 dark:text-blue-300",
  received: "bg-success text-white",
  cancelled: "bg-muted text-muted-foreground line-through",
};

export function StageBadge({ stage, className }: { stage: Stage; className?: string }) {
  const s = stageLabel(stage);
  return (
    <span className={cn("inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium", STAGE_CLS[stage], className)} data-testid="stage">
      {s.en} <span className="ml ml-1 opacity-80">{s.ml}</span>
    </span>
  );
}

/** "Supplier confirmed 12 m on 30-11 (2 days ago)" — a dated answer, never shown as stock. */
export function Confirmation({ r }: { r: Pick<RequestRow, "status" | "availableMtr" | "confirmedAt" | "confirmedDays" | "confirmedVia" | "metres"> }) {
  if (!r.confirmedAt || r.status === "pending" || r.status === "cancelled") return <span className="text-muted-foreground">No answer from the supplier yet</span>;
  const when = `${fmtDate(r.confirmedAt.slice(0, 10))}${r.confirmedDays != null ? ` (${r.confirmedDays === 0 ? "today" : `${r.confirmedDays} day${r.confirmedDays === 1 ? "" : "s"} ago`})` : ""}`;
  const stale = (r.confirmedDays ?? 0) > STALE_DAYS;
  return (
    <span className={cn(stale && "text-warning")}>
      {r.status === "not_available" ? "Supplier said NOT available" : `Supplier confirmed ${r.availableMtr ?? "?"} m${r.status === "partial" ? ` of ${r.metres} m` : ""}`} · {when}
      {r.confirmedVia ? ` · ${r.confirmedVia}` : ""}
      {stale && r.status !== "not_available" ? " — ask again before ordering" : ""}
    </span>
  );
}

export function RequestCard({ r }: { r: RequestRow }) {
  return (
    <Link href={`/procurement/${r.id}`} className={cn("grid gap-1 rounded-xl border bg-card p-3 text-sm hover:bg-accent", r.stage === "cancelled" && "opacity-60")} data-testid="request-card" data-req={r.reqNo}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-mono text-xs text-muted-foreground">{r.reqNo}</span>
        <b className="text-base">{r.fabricCode}</b>
        <span>{r.metres} m</span>
        <span className={r.supplierId == null ? "text-warning" : "text-muted-foreground"} data-testid="card-supplier">{r.supplierId == null ? "Supplier not assigned" : `from ${r.supplierName}`}</span>
        <StageBadge stage={r.stage} className="ml-auto" />
      </div>
      {(r.brandName || r.catalogueName || r.quality) && <div className="text-xs text-muted-foreground" data-testid="card-identity">{[r.brandName && `Brand ${r.brandName}`, r.catalogueName, r.quality].filter(Boolean).join(" · ")}</div>}
      <div className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
        <span className={cn("rounded-full border px-2", r.groupKind === "bulk" && "border-primary/50 text-primary")} data-testid="card-group">{r.groupKind === "bulk" ? "School order" : "Individual"} · {groupLabel(r)}</span>
        {r.customerName && <span>For {r.customerName}</span>}
        {r.orderNo && <span>{r.orderNo}</span>}
        {r.webOrderId && <span>Web order #{r.webOrderId}</span>}
        {r.poNo && <span>{r.poNo}{r.expectedDate ? ` · expected ${fmtDate(r.expectedDate)}` : ""}</span>}
        <Confirmation r={r} />
        {r.supplyFlag && <span className="rounded-full border border-destructive px-2 font-medium text-destructive" data-testid="card-flag" data-flag={r.supplyFlag}>⚠ {r.supplyFlag === "shortfall_on_po" ? `Supplier short ${r.supplyFlagMtr} m` : "MOQ at risk"}</span>}
      </div>
    </Link>
  );
}

export function ProcurementNav({ active }: { active: "requests" | "pos" | "catalogue" | "moq" }) {
  const items = [
    { k: "requests", href: "/procurement", en: "Requests", ml: "അന്വേഷണം" },
    { k: "pos", href: "/procurement/pos", en: "Purchase orders & history", ml: "പർച്ചേസ് ഓർഡർ" },
    { k: "catalogue", href: "/procurement/catalogue", en: "Supplier catalogues", ml: "കാറ്റലോഗ്" },
    { k: "moq", href: "/procurement/moq", en: "MOQ rules", ml: "മിനിമം ഓർഡർ" },
  ];
  return (
    <div className="flex flex-wrap gap-1 rounded-lg border bg-muted p-1 text-sm">
      {items.map((i) => (
        <Link key={i.k} href={i.href} className={cn("rounded-md px-3 py-1.5", active === i.k ? "bg-card font-semibold shadow-sm" : "text-muted-foreground")}>
          {i.en} <span className="ml">{i.ml}</span>
        </Link>
      ))}
    </div>
  );
}

export const NoStockNote = () => (
  <p className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">
    SUXUS keeps no stock of supplier fabric. &quot;Available&quot; here is only what the supplier told us on that day — ask again if it is old. നമ്മുടെ സ്റ്റോക്ക് അല്ല — സപ്ലയർ പറഞ്ഞത് മാത്രം.
  </p>
);

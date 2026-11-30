"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Check, Loader2, RotateCcw, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { setSwatchReview } from "@/lib/actions/catalogue";
import { cn } from "@/lib/utils";
import type { CatalogueRow } from "@/lib/catalogue";

const TYPE: Record<string, { en: string; cls: string }> = {
  confirmed_fabric_code: { en: "Confirmed code", cls: "bg-success/15 text-success" },
  pending_identifier: { en: "Supplier to confirm", cls: "bg-warning/15 text-warning" },
  swatch_number_only: { en: "Swatch no. only", cls: "bg-muted text-muted-foreground" },
  unlabelled: { en: "Unlabelled", cls: "bg-destructive/10 text-destructive" },
};
const STATUS: Record<string, string> = { pending: "border-border", approved: "border-success ring-2 ring-success/30", rejected: "border-destructive/60 opacity-75" };
const FLAG: Record<string, string> = {
  recropped: "re-cut from PDF",
  source_glare: "glare — wait for supplier picture",
  crop_review_poor: "crop may miss fabric",
  crop_review_partial: "crop partly off",
  same_image_two_codes: "same picture as another code",
  duplicate_review: "code printed twice",
  identifier_float_fixed: "number tidied",
};

/** The swatch cards: picture, code, source; the owner approves / rejects one, or every one ticked. */
export function ReviewGrid({ rows, canReview }: { rows: CatalogueRow[]; canReview: boolean }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [picked, setPicked] = React.useState<Set<number>>(new Set());
  const [open, setOpen] = React.useState<CatalogueRow | null>(null);
  const [rejecting, setRejecting] = React.useState<number[] | null>(null);
  const [note, setNote] = React.useState("");
  React.useEffect(() => setPicked(new Set()), [rows]);

  const act = (ids: number[], status: "approved" | "rejected" | "pending", why?: string) =>
    start(async () => {
      const r = await setSwatchReview({ ids, status, note: why });
      if (!r.ok) return void toast.error(r.error);
      if (r.data.skipped.length) toast.warning(`Not changed: ${r.data.skipped.join(" · ")}`, { duration: 9000 });
      if (r.data.changed) toast.success(`${r.data.changed} swatch${r.data.changed === 1 ? "" : "es"} → ${status}`);
      setRejecting(null);
      setNote("");
      setOpen(null);
      router.refresh();
    });

  if (!rows.length) return <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">No swatches for this filter.</p>;
  return (
    <>
      {canReview && (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded-xl border bg-card/95 p-2 text-sm backdrop-blur">
          <button type="button" className="rounded-md border px-2 py-1" onClick={() => setPicked(picked.size === rows.length ? new Set() : new Set(rows.map((r) => r.id)))} data-testid="pick-all">
            {picked.size === rows.length ? "Untick all" : "Tick all on this page"}
          </button>
          <span className="text-muted-foreground">{picked.size} ticked</span>
          <Button
            size="sm"
            disabled={!picked.size || pending}
            data-testid="bulk-approve"
            onClick={() => window.confirm(`Approve ${picked.size} swatch(es)? Check every picture against its code first.`) && act([...picked], "approved")}
          >
            <Check /> Approve ticked
          </Button>
          <Button size="sm" variant="outline" disabled={!picked.size || pending} onClick={() => setRejecting([...picked])}>
            <X /> Reject ticked
          </Button>
          {pending && <Loader2 className="size-4 animate-spin" />}
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6" data-testid="swatch-grid">
        {rows.map((r) => (
          <article key={r.id} className={cn("grid content-start overflow-hidden rounded-xl border bg-card text-sm", STATUS[r.status])} data-testid="swatch-card" data-record={r.recordId} data-status={r.status}>
            <button type="button" className="relative aspect-[4/3] bg-muted" onClick={() => setOpen(r)} aria-label={`Open ${r.identifier ?? r.recordId}`}>
              {r.thumb ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={r.thumb} alt={r.identifier ?? ""} loading="lazy" className="size-full object-cover" />
              ) : (
                <span className="text-xs text-muted-foreground">no picture</span>
              )}
              {canReview && (
                <input
                  type="checkbox"
                  className="absolute left-2 top-2 size-5"
                  checked={picked.has(r.id)}
                  onClick={(e) => e.stopPropagation()}
                  onChange={(e) => {
                    const n = new Set(picked);
                    if (e.target.checked) n.add(r.id);
                    else n.delete(r.id);
                    setPicked(n);
                  }}
                  aria-label="Tick"
                />
              )}
            </button>
            <div className="grid gap-1 p-2">
              <p className="flex items-baseline justify-between gap-1">
                <b className="truncate text-base" data-testid="swatch-code">{r.identifier ?? "—"}</b>
                <span className="font-mono text-[10px] text-muted-foreground">{r.recordId}</span>
              </p>
              <p className="truncate text-xs text-muted-foreground" title={`${r.sourcePdf} · page ${r.page}`}>
                {r.supplier} · p{r.page}
                {r.versionLabel !== "Original" ? ` · ${r.versionLabel}` : ""}
              </p>
              <p className="truncate text-xs">{r.collection}</p>
              <div className="flex flex-wrap gap-1">
                <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-medium", TYPE[r.identifierType]?.cls)}>{TYPE[r.identifierType]?.en ?? r.identifierType}</span>
                {r.flags.map((fl) => (
                  <span key={fl} className={cn("rounded px-1.5 py-0.5 text-[10px]", fl === "recropped" ? "bg-success/10 text-success" : "bg-warning/10 text-warning")}>
                    {FLAG[fl] ?? fl}
                  </span>
                ))}
              </div>
              <p className="text-xs" data-testid="swatch-status">
                {r.status === "approved" ? "✓ Approved" : r.status === "rejected" ? "✗ Rejected" : "Pending"}
                {r.reviewedBy ? <span className="text-muted-foreground"> · {r.reviewedBy}</span> : null}
                {r.note ? <span className="block text-muted-foreground">“{r.note}”</span> : null}
              </p>
              {canReview && (
                <div className="grid grid-cols-3 gap-1">
                  <Button size="sm" variant={r.status === "approved" ? "default" : "outline"} disabled={pending || r.status === "approved" || r.flags.includes("source_glare")} onClick={() => act([r.id], "approved")} data-testid="approve" title={r.flags.includes("source_glare") ? "Glare on the scan — waiting for a better picture from the supplier" : "Approve"}>
                    <Check />
                  </Button>
                  <Button size="sm" variant="outline" disabled={pending || r.status === "pending"} onClick={() => act([r.id], "pending")} title="Back to pending" data-testid="to-pending">
                    <RotateCcw />
                  </Button>
                  <Button size="sm" variant={r.status === "rejected" ? "destructive" : "outline"} disabled={pending || r.status === "rejected"} onClick={() => setRejecting([r.id])} title="Reject" data-testid="reject">
                    <X />
                  </Button>
                </div>
              )}
            </div>
          </article>
        ))}
      </div>

      <Dialog open={!!open} onOpenChange={(o) => !o && setOpen(null)}>
        <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-4xl">
          {open && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {open.identifier ?? "—"} <span className="text-sm font-normal text-muted-foreground">· {open.recordId} · {open.sourcePdf} page {open.page} · {open.collection}</span>
                </DialogTitle>
              </DialogHeader>
              <div className="grid gap-3 md:grid-cols-2">
                <figure className="grid gap-1">
                  <figcaption className="text-xs text-muted-foreground">Swatch picture {open.imageSource === "recrop" ? "(re-cut from the original PDF)" : "(as received)"}</figcaption>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {open.image && <img src={open.image} alt="" className="w-full rounded-lg border" data-testid="dialog-image" />}
                  {open.handover && (
                    <>
                      <figcaption className="mt-2 text-xs text-muted-foreground">Earlier crop (handover) — replaced</figcaption>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={open.handover} alt="" className="w-40 rounded border opacity-80" />
                    </>
                  )}
                </figure>
                <figure className="grid gap-1">
                  <figcaption className="text-xs text-muted-foreground">
                    Original PDF page {open.page}
                    {open.pdf && (
                      <a href={open.pdf} target="_blank" className="ml-2 underline">
                        open the PDF
                      </a>
                    )}
                  </figcaption>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {open.pageImage && <img src={open.pageImage} alt="" className="w-full rounded-lg border" />}
                </figure>
              </div>
              {canReview && (
                <div className="flex flex-wrap gap-2">
                  <Button disabled={pending} onClick={() => act([open.id], "approved")}>
                    <Check /> Approve
                  </Button>
                  <Button variant="outline" disabled={pending} onClick={() => setRejecting([open.id])}>
                    <X /> Reject
                  </Button>
                  <Button variant="ghost" disabled={pending || open.status === "pending"} onClick={() => act([open.id], "pending")}>
                    <RotateCcw /> Back to pending
                  </Button>
                </div>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!rejecting} onOpenChange={(o) => !o && setRejecting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Reject {rejecting?.length ?? 0} swatch(es) — why?</DialogTitle>
          </DialogHeader>
          <div className="flex flex-wrap gap-1 text-sm">
            {["Wrong fabric for this code", "Two fabrics in the picture", "Picture misses the fabric", "Unclear / glare", "Code not readable on the source"].map((s) => (
              <button key={s} type="button" className="rounded-full border px-2 py-0.5" onClick={() => setNote(s)}>
                {s}
              </button>
            ))}
          </div>
          <textarea value={note} onChange={(e) => setNote(e.target.value)} className="min-h-20 rounded-md border bg-background p-2 text-sm" placeholder="Reason" data-testid="reject-note" />
          <Button variant="destructive" disabled={!note.trim() || pending} onClick={() => rejecting && act(rejecting, "rejected", note.trim())} data-testid="reject-confirm">
            Reject
          </Button>
        </DialogContent>
      </Dialog>
    </>
  );
}

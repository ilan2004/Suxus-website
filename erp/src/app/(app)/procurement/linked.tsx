import Link from "next/link";
import type { RequestRow } from "@/lib/procurement";
import { Confirmation, StageBadge } from "./ui";

/** On a stitching / website order: the fabric asked from suppliers for it, and a link to ask for more. */
export function LinkedProcurement({ rows, askHref }: { rows: RequestRow[]; askHref: string }) {
  return (
    <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm print:hidden" data-testid="linked-procurement">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-semibold">Fabric from supplier <span className="ml">സപ്ലയറിൽ നിന്നുള്ള തുണി</span></h2>
        <Link href={askHref} className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-accent" data-testid="ask-for-order">Ask supplier for fabric</Link>
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground">None asked yet.</p>
      ) : (
        rows.map((r) => (
          <Link key={r.id} href={`/procurement/${r.id}`} className="grid gap-0.5 rounded-lg border p-2 hover:bg-accent">
            <span className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs text-muted-foreground">{r.reqNo}</span><b>{r.fabricCode}</b> {r.metres} m · {r.supplierName}<StageBadge stage={r.stage} className="ml-auto" /></span>
            <span className="text-xs text-muted-foreground"><Confirmation r={r} />{r.poNo ? ` · ${r.poNo}` : ""}</span>
          </Link>
        ))
      )}
    </section>
  );
}

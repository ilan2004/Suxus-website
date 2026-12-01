import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { features } from "@/lib/db/features";
import { getSettings } from "@/lib/settings";
import { PageHeader } from "@/components/app/page-header";
import { poFull } from "@/lib/procurement";
import { instructionText } from "@/lib/procurement-rules";
import { fmtDate } from "@/lib/utils";
import { PoActions } from "./po-actions";

export const metadata = { title: "Purchase order" };
/** a purchase order shows paise: ₹387.37, ₹23,242.20 (never rounded, never a missing trailing zero) */
const money2 = (n: number) => "₹" + Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** One purchase order: printable for the supplier (no customer names on the print), receive / cancel. */
export default async function PoPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireUser();
  if (!(await features()).procurement) notFound();
  const po = await poFull(Number((await params).id));
  if (!po) notFound();
  const prices = can(session.role, "prices");
  const shop = (await getSettings()).shop;
  return (
    <>
      <div className="print:hidden">
        <PageHeader title={`${po.poNo} · ${po.supplierName}`} ml="പർച്ചേസ് ഓർഡർ" description={`Status: ${po.status}`} actions={<Link href="/procurement/pos" className="inline-flex h-9 items-center rounded-md border bg-card px-3 text-sm">All purchase orders</Link>} />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <article className="grid content-start gap-3 rounded-xl border bg-card p-5 text-sm print:border-0" data-testid="po-sheet">
          <div className="flex justify-between gap-4">
            <div>
              <p className="text-lg font-bold">{shop.name}</p>
              <p className="text-xs text-muted-foreground">{[shop.address1, shop.address2, shop.phone].filter(Boolean).join(" · ")}</p>
            </div>
            <div className="whitespace-nowrap text-right">
              <p className="text-lg font-bold">PURCHASE ORDER</p>
              <p className="font-mono">{po.poNo}</p>
              <p>Date {fmtDate(po.orderDate)}</p>
              {po.expectedDate && <p>Deliver by <b>{fmtDate(po.expectedDate)}</b></p>}
            </div>
          </div>
          <p>To: <b>{po.supplierName}</b></p>
          <table className="w-full">
            <thead className="border-b text-left text-xs text-muted-foreground"><tr><th className="py-1">#</th><th>Fabric code</th><th>Brand · catalogue · quality</th><th className="text-right">Metres</th>{prices && <th className="text-right">Rate</th>}{prices && <th className="text-right">Amount</th>}</tr></thead>
            <tbody>
              {po.lines.map((l, i) => (
                <tr key={l.id} className="border-b" data-testid="po-row">
                  <td className="py-1">{i + 1}</td><td><b>{l.fabricCode}</b></td><td className="text-xs" data-testid="po-identity">{[l.brandName, l.catalogueName, l.quality].filter(Boolean).join(" · ")}</td><td className="text-right">{l.metres}</td>
                  {prices && <td className="text-right">{money2(l.rate)}</td>}{prices && <td className="text-right">{money2(l.amount)}</td>}
                </tr>
              ))}
            </tbody>
            {prices && <tfoot><tr><td colSpan={5} className="py-1 text-right font-semibold">Total</td><td className="text-right font-semibold">{money2(po.total)}</td></tr></tfoot>}
          </table>
          {instructionText(po.instructionCodes).length > 0 && (
            <div data-testid="po-instructions">
              <p className="text-xs font-semibold">Instructions</p>
              <ul className="list-disc pl-5 text-xs">{instructionText(po.instructionCodes).map((t) => <li key={t}>{t}</li>)}</ul>
            </div>
          )}
          {po.cancelledReason && <p className="text-destructive">Cancelled — {po.cancelledReason}</p>}
          {!prices && <p className="rounded-lg border border-dashed p-2 text-xs text-muted-foreground print:hidden" data-testid="notes-hidden">Notes and reasons on this purchase order are visible to the owner and partners only.</p>}
          {po.flags.length > 0 && (
            <div className="grid gap-1 rounded-lg border-2 border-destructive/70 bg-destructive/10 p-3 print:hidden" data-testid="po-flags">
              <p className="font-semibold text-destructive">⚠ Shortfall / MOQ at risk — this purchase order cannot be closed until it is resolved by the owner or a partner</p>
              {po.flags.map((f) => <p key={f.id} className="text-xs" data-testid="po-flag" data-flag={f.flag}>{f.fabricCode} (<Link href={`/procurement/${f.id}`} className="underline">{f.reqNo}</Link>): <b>{f.flag === "shortfall_on_po" ? "Supplier shortfall" : "MOQ at risk"}</b> — {f.detail}</p>)}
            </div>
          )}
          {(po.receipts.length > 0 || po.receiptConfirmedBy) && (
            <div className="grid gap-1 text-xs print:hidden" data-testid="po-receipts">
              <p className="font-semibold text-foreground">Receipts</p>
              {po.receipts.map((x) => <p key={x.id}>{new Date(x.recordedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "short", timeStyle: "short" })} · {po.lines.find((l) => l.id === x.poLineId)?.fabricCode} · {x.metres} m · recorded by {x.recordedBy}</p>)}
              {po.receiptConfirmedBy && <p className="font-medium text-success" data-testid="po-confirmed">Receipt confirmed by {po.receiptConfirmedBy}{po.receiptNote ? ` — ${po.receiptNote}` : ""}</p>}
            </div>
          )}
          {po.changes.length > 0 && (
            <div className="grid gap-1 text-xs print:hidden" data-testid="po-changes">
              <p className="font-semibold text-foreground">Ordered quantity changes</p>
              {po.changes.map((c) => <p key={c.id}>{c.fabricCode}: {c.oldMetres} → {c.newMetres} m · supplier re-confirmed via {c.supplierVia} · {c.reason} · {c.by}</p>)}
            </div>
          )}
          <div className="grid gap-1 border-t pt-2 text-xs text-muted-foreground print:hidden">
            <p className="font-medium text-foreground" data-testid="po-group">Order group (internal — not printed): {po.groupKind === "bulk" ? "school Bulk Order" : po.groupKind === "mixed" ? "mixed (made before order groups existed)" : "individual order"} {po.groupKey ?? ""}</p>
            {po.lines.map((l) => (
              <p key={l.id}>{l.fabricCode}: {l.requestId ? <Link href={`/procurement/${l.requestId}`} className="underline">{l.reqNo}</Link> : "—"}{l.orderNo ? <> · <Link href={`/orders/${l.orderId}`} className="underline">{l.orderNo}</Link></> : ""}{l.customerName ? ` · ${l.customerName}` : ""}</p>
            ))}
          </div>
        </article>
        <div className="print:hidden"><PoActions id={po.id} status={po.status} prices={prices} version={po.rowVersion} lines={po.lines.map((l) => ({ id: l.id, fabricCode: l.fabricCode, metres: l.metres, receivedMetres: l.receivedMetres, shortfall: po.flags.find((f) => f.id === l.requestId && f.flag === "shortfall_on_po")?.mtr ?? null }))} /></div>
      </div>
    </>
  );
}

import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { features } from "@/lib/db/features";
import { getSettings } from "@/lib/settings";
import { PageHeader } from "@/components/app/page-header";
import { poFull } from "@/lib/procurement";
import { fmtDate, rupees } from "@/lib/utils";
import { PoActions } from "./po-actions";
import { poText } from "@/lib/procurement-wa";
import { SupplierWhatsApp } from "@/components/app/supplier-whatsapp";

export const metadata = { title: "Purchase order" };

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
            <div className="text-right">
              <p className="text-lg font-bold">PURCHASE ORDER</p>
              <p className="font-mono">{po.poNo}</p>
              <p>Date {fmtDate(po.orderDate)}</p>
              {po.expectedDate && <p>Deliver by <b>{fmtDate(po.expectedDate)}</b></p>}
            </div>
          </div>
          <p>To: <b>{po.supplierName}</b></p>
          <table className="w-full">
            <thead className="border-b text-left text-xs text-muted-foreground"><tr><th className="py-1">#</th><th>Fabric code</th><th>Description</th><th className="text-right">Metres</th>{prices && <th className="text-right">Rate</th>}{prices && <th className="text-right">Amount</th>}</tr></thead>
            <tbody>
              {po.lines.map((l, i) => (
                <tr key={l.id} className="border-b" data-testid="po-row">
                  <td className="py-1">{i + 1}</td><td><b>{l.fabricCode}</b></td><td className="text-xs">{l.description}</td><td className="text-right">{l.metres}</td>
                  {prices && <td className="text-right">{rupees(l.rate)}</td>}{prices && <td className="text-right">{rupees(l.amount)}</td>}
                </tr>
              ))}
            </tbody>
            {prices && <tfoot><tr><td colSpan={5} className="py-1 text-right font-semibold">Total</td><td className="text-right font-semibold">{rupees(po.total)}</td></tr></tfoot>}
          </table>
          {po.note && <p>Note: {po.note}</p>}
          {po.cancelledReason && <p className="text-destructive">Cancelled — {po.cancelledReason}</p>}
          <div className="grid gap-1 border-t pt-2 text-xs text-muted-foreground print:hidden">
            <p className="font-medium text-foreground">For (internal — not printed):</p>
            {po.lines.map((l) => (
              <p key={l.id}>{l.fabricCode}: {l.requestId ? <Link href={`/procurement/${l.requestId}`} className="underline">{l.reqNo}</Link> : "—"}{l.orderNo ? <> · <Link href={`/orders/${l.orderId}`} className="underline">{l.orderNo}</Link></> : ""}{l.customerName ? ` · ${l.customerName}` : ""}</p>
            ))}
          </div>
        </article>
        <div className="grid content-start gap-3 print:hidden">
          {po.status === "placed" && prices && (
            <SupplierWhatsApp kind="po" id={po.id} supplierId={po.supplierId} supplierName={po.supplierName} phone={po.supplierPhone} text={poText({ poNo: po.poNo, supplierName: po.supplierName, orderDate: po.orderDate, expectedDate: po.expectedDate, note: po.note, total: po.total, lines: po.lines }, shop, prices)} title="Send the order to the supplier" ml="ഓർഡർ WhatsApp-ൽ അയക്കുക" />
          )}
          <PoActions id={po.id} status={po.status} prices={prices} />
        </div>
      </div>
    </>
  );
}

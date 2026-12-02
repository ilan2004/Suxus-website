import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { features } from "@/lib/db/features";
import { PageHeader } from "@/components/app/page-header";
import { requestFull } from "@/lib/procurement";
import { cn, fmtDate, rupees } from "@/lib/utils";
import { Confirmation, NoStockNote, StageBadge } from "../ui";
import { RequestActions } from "./actions";
import { getSettings } from "@/lib/settings";
import { supplierAskText } from "@/lib/procurement-wa";
import { SupplierWhatsApp } from "@/components/app/supplier-whatsapp";

export const metadata = { title: "Supplier request" };

const FLOW = ["waiting", "available", "approved", "ordered", "received"] as const;
const FLOW_LABEL: Record<(typeof FLOW)[number], string> = { waiting: "Asked supplier", available: "Supplier confirmed", approved: "Customer OK", ordered: "PO placed", received: "Fabric received" };

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireUser();
  if (!(await features()).procurement) notFound();
  const r = await requestFull(Number((await params).id));
  if (!r) notFound();
  const prices = can(session.role, "prices");
  const reached = r.stage === "partial" ? 1 : FLOW.indexOf(r.stage as (typeof FLOW)[number]);
  const shop = (await getSettings()).shop;
  const canAsk = ["waiting", "available", "partial", "not_available", "approved"].includes(r.stage);
  const askText = supplierAskText(
    { reqNo: r.reqNo, supplierName: r.supplierName, fabricCode: r.fabricCode, fabricDesc: r.fabricDesc, metres: r.metres, again: r.responses.some((a) => a.status !== "asked"), swatch: r.swatch ? { sourcePdf: r.swatch.sourcePdf, page: r.swatch.page, collection: r.swatch.collection, image: r.swatch.image } : null },
    shop,
  );
  return (
    <>
      <PageHeader
        title={`${r.reqNo} · ${r.fabricCode}`}
        ml="സപ്ലയർ അന്വേഷണം"
        description={`${r.metres} m from ${r.supplierName} · asked by ${r.createdBy ?? "—"} on ${fmtDate(r.createdAt.slice(0, 10))}`}
        actions={<Link href="/procurement" className="inline-flex h-9 items-center rounded-md border bg-card px-3 text-sm">All requests</Link>}
      />
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="grid content-start gap-4">
          <section className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4" data-testid="request-head">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {r.swatch?.thumb && <img src={r.swatch.thumb} alt="" className="h-20 w-32 rounded-lg border object-cover" />}
            <div className="grid min-w-0 flex-1 gap-0.5">
              <p className="text-xl font-semibold">{r.fabricCode} <span className="text-base font-normal text-muted-foreground">· {r.metres} m</span></p>
              <p className="text-sm text-muted-foreground">{r.supplierName}{r.fabricDesc ? ` · ${r.fabricDesc}` : ""}</p>
              {r.swatch && r.swatch.identifierType !== "confirmed_fabric_code" && <p className="text-xs text-warning">Catalogue code not confirmed by the supplier yet — confirm it when you ask</p>}
              <p className="text-sm">
                {r.orderId ? <>For <Link href={`/orders/${r.orderId}`} className="font-medium underline" data-testid="link-order">{r.orderNo}</Link>{r.customerName ? ` · ${r.customerName}` : ""}</> : r.webOrder ? <>For <Link href={`/web-orders/${r.webOrder.id}`} className="font-medium underline">website order #{r.webOrder.id}</Link> · {r.webOrder.name}</> : r.customerName ? <>For {r.customerName}</> : <span className="text-muted-foreground">Not linked to an order</span>}
              </p>
            </div>
            <StageBadge stage={r.stage} />
          </section>

          {r.stage !== "cancelled" && r.stage !== "not_available" && (
            <ol className="grid grid-cols-5 gap-1 text-center text-xs" data-testid="flow">
              {FLOW.map((k, i) => (
                <li key={k} className={cn("rounded-md border px-1 py-2", i <= reached ? "border-success bg-success/10 font-medium" : "text-muted-foreground")}>
                  {FLOW_LABEL[k]}
                </li>
              ))}
            </ol>
          )}

          <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm">
            <h2 className="font-semibold">Supplier&apos;s latest answer <span className="ml">സപ്ലയർ പറഞ്ഞത്</span></h2>
            <p data-testid="confirmation"><Confirmation r={r} /></p>
            {(r.status === "available" || r.status === "partial") && (
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 sm:grid-cols-4">
                <div><dt className="text-xs text-muted-foreground">Confirmed metres</dt><dd>{r.availableMtr} m</dd></div>
                {prices && <div><dt className="text-xs text-muted-foreground">Supplier rate</dt><dd>{r.supplierRate != null ? `${rupees(r.supplierRate)}/m` : "—"}</dd></div>}
                <div><dt className="text-xs text-muted-foreground">Minimum order</dt><dd>{r.moqMtr != null ? `${r.moqMtr} m` : "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Delivery time</dt><dd>{r.leadDays != null ? `${r.leadDays} day${r.leadDays === 1 ? "" : "s"}` : "—"}</dd></div>
                {r.supplierRef && <div><dt className="text-xs text-muted-foreground">Supplier ref</dt><dd>{r.supplierRef}</dd></div>}
              </dl>
            )}
            {prices && (r.sellingRate != null || r.customerApprovedAt) && (
              <p data-testid="approval">
                Customer price {r.sellingRate != null ? `${rupees(r.sellingRate)}/m` : "—"}
                {r.sellingRate != null && r.supplierRate != null ? <span className="text-muted-foreground"> (margin {rupees(r.sellingRate - r.supplierRate)}/m)</span> : null}
                {" · "}
                {r.customerApprovedAt ? <b className="text-success">Customer approved ({r.customerApprovedBy}, {fmtDate(r.customerApprovedAt.slice(0, 10))})</b> : <span className="text-warning">Customer has not approved yet</span>}
                {r.customerApprovalNote && <span className="block text-xs text-muted-foreground">{r.customerApprovalNote}</span>}
              </p>
            )}
            {r.poId && (
              <p data-testid="po-line">
                Purchase order <Link href={`/procurement/pos/${r.poId}`} className="font-semibold underline">{r.poNo}</Link>
                {r.expectedDate ? ` · expected ${fmtDate(r.expectedDate)}` : ""}
                {r.receivedAt ? ` · received ${fmtDate(r.receivedAt.slice(0, 10))}` : ""}
              </p>
            )}
            {r.cancelledReason && <p className="text-destructive">Cancelled — {r.cancelledReason}</p>}
            {r.note && <p className="text-muted-foreground">Note: {r.note}</p>}
          </section>

          <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm">
            <h2 className="font-semibold">Answers from the supplier <span className="ml">മുമ്പത്തെ മറുപടികൾ</span></h2>
            {r.responses.length === 0 ? <p className="text-muted-foreground">None yet.</p> : (
              <table className="w-full" data-testid="answers">
                <tbody>
                  {r.responses.map((a) => (
                    <tr key={a.id} className="border-t">
                      <td className="py-1 pr-2 text-xs text-muted-foreground">{new Date(a.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "short", timeStyle: "short" })}</td>
                      <td className="py-1 pr-2">{a.status === "asked" ? "asked the supplier" : a.status.replace("_", " ")}{a.availableMtr != null ? ` · ${a.availableMtr} m` : ""}{prices && a.supplierRate != null ? ` · ${rupees(a.supplierRate)}/m` : ""}{a.leadDays != null ? ` · ${a.leadDays} d` : ""}</td>
                      <td className="py-1 pr-2 text-xs">{[a.via, a.supplierRef, a.note].filter(Boolean).join(" · ")}</td>
                      <td className="py-1 text-xs text-muted-foreground">{a.recordedBy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {prices && (
            <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm">
              <h2 className="font-semibold">Earlier purchases of {r.fabricCode} <span className="ml">മുമ്പ് വാങ്ങിയത്</span></h2>
              {r.history.length === 0 ? <p className="text-muted-foreground">No earlier purchase orders for this code.</p> : (
                <table className="w-full" data-testid="code-history">
                  <tbody>
                    {r.history.map((h, i) => (
                      <tr key={i} className="border-t">
                        <td className="py-1 pr-2"><Link href={`/procurement/pos/${h.poId}`} className="underline">{h.poNo}</Link></td>
                        <td className="py-1 pr-2">{fmtDate(h.orderDate)}</td>
                        <td className="py-1 pr-2">{h.supplierName}</td>
                        <td className="py-1 pr-2">{h.metres} m @ {rupees(h.rate)}</td>
                        <td className="py-1">{h.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>
          )}
          <NoStockNote />
        </div>
        <div className="grid content-start gap-4">
        {canAsk && (
          <SupplierWhatsApp kind="ask" id={r.id} supplierId={r.supplierId} supplierName={r.supplierName} phone={r.supplierPhone} text={askText} title={r.responses.some((a) => a.status !== "asked") ? "Ask the supplier again on WhatsApp" : "Ask the supplier on WhatsApp"} ml="സപ്ലയറോട് WhatsApp-ൽ ചോദിക്കുക" />
        )}
        <RequestActions
          r={{ id: r.id, reqNo: r.reqNo, stage: r.stage, status: r.status, metres: r.metres, availableMtr: r.availableMtr, supplierRate: prices ? r.supplierRate : null, sellingRate: prices ? r.sellingRate : null, leadDays: r.leadDays, moqMtr: r.moqMtr, supplierRef: r.supplierRef, poId: r.poId, approved: !!r.customerApprovedAt, confirmedDays: r.confirmedDays }}
          prices={prices}
        />
        </div>
      </div>
    </>
  );
}

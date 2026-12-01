import Link from "next/link";
import { notFound } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { features } from "@/lib/db/features";
import { getDb, schema } from "@/lib/db";
import { PageHeader } from "@/components/app/page-header";
import { activeMoqRules, exceptionsForRequest, groupLabel, requestFull, requestMoq } from "@/lib/procurement";
import { moqText } from "@/lib/moq";
import { cn, fmtDate, rupees } from "@/lib/utils";
import { Confirmation, NoStockNote, StageBadge } from "../ui";
import { RequestActions } from "./actions";
import { AssignSupplier } from "./assign-supplier";
import { ExceptionBox } from "./exception-box";

export const metadata = { title: "Supplier request" };

const FLOW = ["waiting", "available", "approved", "ordered", "received"] as const;
const FLOW_LABEL: Record<(typeof FLOW)[number], string> = { waiting: "Asked supplier", available: "Supplier confirmed", approved: "Customer OK", ordered: "PO placed", received: "Fabric received" };

export default async function RequestPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireUser();
  if (!(await features()).procurement) notFound();
  const r = await requestFull(Number((await params).id));
  if (!r) notFound();
  const prices = can(session.role, "prices");
  const suppliers = prices && r.supplierId == null ? await (await getDb()).select({ id: schema.suppliers.id, name: schema.suppliers.name }).from(schema.suppliers).orderBy(schema.suppliers.name) : [];
  const moq = await requestMoq(r);
  const rule = moq.unit?.ruleId ? (await activeMoqRules()).find((x) => x.id === moq.unit!.ruleId) : null;
  const exceptions = moq.unit && (moq.unit.status === "short" || (moq.unit.status === "met" && moq.unit.hasPo)) ? (await exceptionsForRequest(r.groupKey, r.supplierId)).filter((e) => e.unitKey === moq.unit!.unitKey) : [];
  const reached = r.stage === "partial" ? 1 : FLOW.indexOf(r.stage as (typeof FLOW)[number]);
  return (
    <>
      <PageHeader
        title={`${r.reqNo} · ${r.fabricCode}`}
        ml="സപ്ലയർ അന്വേഷണം"
        description={`${r.metres} m · ${r.supplierId == null ? "Supplier not assigned" : `supplier ${r.supplierName}`} · asked by ${r.createdBy ?? "—"} on ${fmtDate(r.createdAt.slice(0, 10))}`}
        actions={<Link href="/procurement" className="inline-flex h-9 items-center rounded-md border bg-card px-3 text-sm">All requests</Link>}
      />
      <div className="grid gap-4 lg:grid-cols-[1fr_380px]">
        <div className="grid content-start gap-4">
          <section className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-4" data-testid="request-head">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {r.swatch?.thumb && <img src={r.swatch.thumb} alt="" className="h-20 w-32 rounded-lg border object-cover" />}
            <div className="grid min-w-0 flex-1 gap-0.5">
              <p className="text-xl font-semibold">{r.fabricCode} <span className="text-base font-normal text-muted-foreground">· {r.metres} m</span></p>
              <p className="text-sm" data-testid="req-supplier">Supplier: {r.supplierId == null ? <b className="text-warning">Supplier not assigned</b> : <b>{r.supplierName}</b>}</p>
              <p className="text-sm text-muted-foreground" data-testid="req-identity">{[r.brandName && `Brand ${r.brandName}`, r.catalogueName && `Catalogue ${r.catalogueName}`, r.quality && `Quality ${r.quality}`].filter(Boolean).join(" · ") || "Brand / catalogue / quality not recorded"}{r.fabricDesc ? ` · ${r.fabricDesc}` : ""}</p>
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

          {r.supplyFlag && (
            <section className="rounded-xl border-2 border-destructive/70 bg-destructive/10 p-4 text-sm" data-testid="supply-flag" data-flag={r.supplyFlag}>
              <p className="font-semibold text-destructive">{r.supplyFlag === "shortfall_on_po" ? "⚠ Supplier shortfall on the purchase order" : "⚠ MOQ at risk"}</p>
              <p>{r.supplyFlagNote}</p>
              <p className="text-xs text-muted-foreground">{r.supplyFlag === "shortfall_on_po" ? <>Open the purchase order {r.poId ? <Link href={`/procurement/pos/${r.poId}`} className="underline">{r.poNo}</Link> : null}: re-confirm with the supplier, reduce the ordered quantity (the customer must re-approve) or cancel the order.</> : "The owner can record the supplier's agreement for a lower quantity (the owner must approve), or the order must be topped up."}</p>
            </section>
          )}

          {!prices && <p className="rounded-lg border border-dashed p-2 text-xs text-muted-foreground" data-testid="notes-hidden">Notes, reasons and the supplier&apos;s evidence on this request are visible to the owner and partners only.</p>}
          <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm" data-testid="group-moq">
            <h2 className="font-semibold">Order group & MOQ <span className="ml">ഓർഡർ ഗ്രൂപ്പ് / മിനിമം ഓർഡർ</span></h2>
            <p data-testid="group-label">{r.groupKind === "bulk" ? "School order" : "Individual order"}: <b>{groupLabel(r)}</b> <span className="text-xs text-muted-foreground">— quantities of other orders are never added to this one</span></p>
            {moq.unit && (
              <p data-testid="moq-status" className={cn(moq.unit.status === "short" && "text-warning", moq.unit.status === "met" && "text-success")}>
                <b>{moqText(moq.unit)}</b>
                {rule ? <span className="text-muted-foreground"> · rule: {rule.scope} · {rule.basis === "per_shade" ? "per shade" : "per quality"} · {rule.noMoq ? "no MOQ required" : `${rule.minMetres} m`}</span> : null}
                {moq.unit.status === "not_set" && r.moqMtr != null ? <span className="text-muted-foreground"> · the supplier mentioned {r.moqMtr} m — the owner can record it as a rule</span> : null}
              </p>
            )}
            {moq.unit && r.stage !== "cancelled" && (
              <p className="text-xs text-muted-foreground" data-testid="moq-counted">
                {moq.counted > 0 ? <>This request counts <b>{moq.counted} m</b> towards the MOQ{moq.counted < r.metres ? ` (of ${r.metres} m asked — the lower of the asked and the supplier-confirmed quantity)` : ""}.</> : <>This request does <b>not count</b> towards the MOQ yet — it needs the supplier&apos;s confirmation (available / part) <i>and</i> the customer&apos;s approval.</>}
                {" "}All requests and purchase orders of this order group and supplier are added together{moq.unit.hasPo ? " — a purchase order already exists" : ""}.
              </p>
            )}
            {moq.unit && (moq.unit.status === "short" || (moq.unit.status === "met" && moq.unit.hasPo)) && moq.counted > 0 && r.stage !== "cancelled" && r.stage !== "received" && (!r.poId || r.supplyFlag === "moq_at_risk") && <ExceptionBox afterPo={!!moq.unit.hasPo} requestId={r.id} unit={{ label: moq.unit.label, moq: moq.unit.moq!, metres: moq.unit.metres, shortBy: moq.unit.shortBy }} exceptions={exceptions.map((e) => ({ id: e.id, status: e.status, agreedMetres: e.agreedMetres, moqMetres: e.moqMetres, supplierAgreedBy: e.supplierAgreedBy, supplierAgreedVia: e.supplierAgreedVia, supplierAgreedOn: e.supplierAgreedOn, supplierEvidence: e.supplierEvidence, ownerDecidedBy: e.ownerDecidedBy, ownerNote: e.ownerNote, poId: e.poId }))} canRecord={prices} isOwner={session.role === "owner"} />}
          </section>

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
            {r.customerApprovedAt && r.approvedMetres != null && (
              <p data-testid="approval-snapshot">Approved by the customer: <b>{r.approvedMetres} m</b>{prices && r.approvedRate != null ? <> at <b>{rupees(r.approvedRate)}/m</b></> : null} <span className="text-xs text-muted-foreground">(approval v{r.approvalVersion})</span></p>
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
                      <td className="py-1 pr-2">{a.status.replace("_", " ")}{a.availableMtr != null ? ` · ${a.availableMtr} m` : ""}{prices && a.supplierRate != null ? ` · ${rupees(a.supplierRate)}/m` : ""}{a.leadDays != null ? ` · ${a.leadDays} d` : ""}</td>
                      <td className="py-1 pr-2 text-xs">{[a.via, a.supplierRef, a.note].filter(Boolean).join(" · ")}{a.impactNote ? <span className="block font-medium text-destructive" data-testid="answer-impact">{a.impactNote}</span> : null}</td>
                      <td className="py-1 text-xs text-muted-foreground">{a.recordedBy}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm" data-testid="approval-history">
            <h2 className="font-semibold">Customer approval history <span className="ml">അംഗീകാര ചരിത്രം</span></h2>
            {r.approvals.length === 0 ? <p className="text-muted-foreground">No approval recorded.</p> : (
              <table className="w-full">
                <tbody>
                  {r.approvals.map((a) => (
                    <tr key={a.id} className="border-t" data-testid="approval-row" data-event={a.event}>
                      <td className="py-1 pr-2 text-xs text-muted-foreground">{new Date(a.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "short", timeStyle: "short" })}</td>
                      <td className="py-1 pr-2">v{a.version} · <b>{a.event}</b>{a.metres != null ? ` · ${a.metres} m` : ""}{prices && a.sellingRate != null ? ` @ ${rupees(a.sellingRate)}/m` : ""}</td>
                      <td className="py-1 pr-2 text-xs">{a.reason}</td>
                      <td className="py-1 text-xs text-muted-foreground">{a.by}</td>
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
        {prices && r.supplierId == null && !r.poId && r.stage !== "cancelled" && <AssignSupplier id={r.id} suppliers={suppliers} />}
        <RequestActions
          r={{ id: r.id, reqNo: r.reqNo, stage: r.stage, status: r.status, metres: r.metres, availableMtr: r.availableMtr, ...(prices ? { supplierRate: r.supplierRate, sellingRate: r.sellingRate } : {}), leadDays: r.leadDays, moqMtr: r.moqMtr, supplierRef: r.supplierRef, poId: r.poId, approved: !!r.customerApprovedAt, approvedMetres: r.approvedMetres, version: r.rowVersion, confirmedDays: r.confirmedDays, canCancel: prices || !r.customerApprovedAt }}
          prices={prices}
        />
        </div>
      </div>
    </>
  );
}

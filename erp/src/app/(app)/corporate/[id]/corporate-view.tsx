"use client";

import * as React from "react";
import Link from "next/link";
import { filledFirst } from "@/lib/measurements";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  CircleDollarSign,
  FileText,
  Link2,
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  Ruler,
  Send,
  Tag,
  Trash2,
  TriangleAlert,
  Unlink,
  UserCheck,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Field } from "@/components/app/field";
import { SearchSelect } from "@/components/app/search-select";
import { StatusBadge } from "@/components/app/status-badge";
import { PayDialog } from "@/components/forms/pay-dialog";
import { MeasurementDialog, type MeasurementRow } from "@/components/forms/measurement-dialog";
import {
  addCorporatePayment,
  deleteCorporateOrder,
  deleteCorporatePayment,
  deleteCorporateStaff,
  linkCorporateStaffOrder,
  markReadyMessageSent,
  saveCorporateStaff,
  setCorporateOrderStatus,
  setCorporateStaffStatus,
  type CorporateStaffInput,
} from "@/lib/actions/corporate";
import { CO_ORDER_STATUSES, CO_STAFF_STATUSES, readyMessage, staffSummary } from "@/lib/corporate";
import type { CorporateDetail } from "@/lib/corporate-queries";
import { formatPhone } from "@/lib/phone";
import { cn, fmtDate, rupees, today, waLink } from "@/lib/utils";

type Staff = CorporateDetail["staff"][number];
type Cust = { id: number; code: string; name: string; phone: string | null; place: string | null };

export function CorporateView({
  data,
  measurements,
  customers,
  modes,
  customerTypes,
  fits,
  isPartner,
}: {
  data: CorporateDetail;
  measurements: MeasurementRow[];
  customers: Cust[];
  modes: string[];
  customerTypes: string[];
  fits: string[];
  isPartner: boolean;
}) {
  const router = useRouter();
  const { order: o, staff } = data;
  const sum = staffSummary(staff);
  const [staffDlg, setStaffDlg] = React.useState<CorporateStaffInput | null>(null);
  const [measure, setMeasure] = React.useState<Partial<MeasurementRow> | null>(null);
  const [history, setHistory] = React.useState<MeasurementRow[]>([]);
  const [collect, setCollect] = React.useState<Staff | null>(null);
  const [sendAll, setSendAll] = React.useState(false);
  const [pay, setPay] = React.useState(false);
  const [busy, start] = React.useTransition();
  // A staff member's own stitching order (garments + fabric bill) billed to the company, or taken off again
  const linkOrder = (staffId: number, orderId: number | null, orderNo: string, due?: number) => {
    const q = orderId
      ? `Bill ${orderNo} to ${o.companyName}?\n\n${rupees(due ?? 0)} goes on the company bill, and ${orderNo} no longer shows a balance on him.`
      : `Take ${orderNo} off the company bill?\n\nIts balance goes back on him.`;
    if (!confirm(q)) return;
    start(async () => {
      const r = await linkCorporateStaffOrder(staffId, orderId);
      if (!r.ok) return void toast.error(r.error);
      toast.success(orderId ? `${orderNo} billed to ${o.orderNo}` : `${orderNo} taken off the company bill`);
      router.refresh();
    });
  };
  const pendingRows = staff.filter((s) => s.status === "Ready");
  // After "Save and measure": open his measurements once the refreshed staff list has him
  const [measureNext, setMeasureNext] = React.useState<number | null>(null);

  const openMeasure = (wearerId: number | null, customerId: number | null) => {
    if (!wearerId || !customerId) return toast.error("Save the staff member first");
    const mine = filledFirst(measurements.filter((m) => m.wearerId === wearerId));
    setHistory(mine);
    // His latest shirt record is opened to check / change; otherwise a new record under the company
    const last = mine.find((m) => m.garmentType === "Shirt") ?? mine[0];
    setMeasure(last ? { ...last } : { customerId, wearerId, garmentType: "Shirt", date: today() });
  };

  React.useEffect(() => {
    if (!measureNext) return;
    const s = staff.find((x) => x.wearerId === measureNext);
    if (!s) return;
    setMeasureNext(null);
    openMeasure(s.wearerId, s.wearerCustomerId);
  }, [staff, measurements, measureNext]); // eslint-disable-line react-hooks/exhaustive-deps

  const changeStatus = (s: Staff, status: string) => {
    if (status === s.status) return;
    if (status === "Collected") return setCollect(s);
    start(async () => {
      const r = await setCorporateStaffStatus({ staffId: s.id, status: status as (typeof CO_STAFF_STATUSES)[number] });
      if (!r.ok) return void toast.error(r.error);
      r.data.warnings.forEach((w) => toast.warning(w));
      toast.success(`${s.staffName}: ${status}`);
      router.refresh();
    });
  };

  const sendReady = (s: Staff) => {
    const url = waLink(s.phone, readyMessage({ staffName: s.staffName, item: s.item, qty: s.qty, orderNo: o.orderNo }));
    if (!url) return toast.error(`No WhatsApp number for ${s.staffName}`);
    window.open(url, "_blank", "noopener");
    void markReadyMessageSent([s.id]).then(() => router.refresh());
  };

  const fabricShort = data.fabricLeft != null && data.metresToCut > data.fabricLeft;
  const embShort = data.emb != null && data.piecesToCut > data.emb;

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="ghost" size="icon" asChild>
          <Link href="/corporate" aria-label="Back">
            <ArrowLeft />
          </Link>
        </Button>
        <div>
          <h1 className="font-display text-2xl font-semibold">
            {o.orderNo} · {o.companyName}
          </h1>
          <p className="text-sm text-muted-foreground" data-testid="staff-summary">
            {sum.staff} staff · {sum.ready} ready · {sum.pending} pending collection
          </p>
        </div>
        <select
          aria-label="Order status"
          className="h-9 rounded-md border bg-background px-2 text-sm"
          value={o.status}
          onChange={(e) =>
            start(async () => {
              const r = await setCorporateOrderStatus(o.id, e.target.value);
              if (!r.ok) toast.error(r.error);
              router.refresh();
            })
          }
        >
          {CO_ORDER_STATUSES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <div className="ml-auto flex flex-wrap gap-2">
          <Button onClick={() => window.open(`/print/corporate-bill/${o.id}`, "_blank")}>
            <FileText /> Company bill
          </Button>
          <Button variant="outline" onClick={() => window.open(`/print/corporate-tag/${o.id}`, "_blank")} disabled={!staff.length}>
            <Printer /> All tags
          </Button>
          <Button variant="outline" asChild>
            <Link href={`/corporate/${o.id}/edit`}>
              <Pencil /> Edit
            </Link>
          </Button>
          {isPartner && (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Delete order"
              onClick={() =>
                confirm(`Delete ${o.orderNo}?`) &&
                start(async () => {
                  const r = await deleteCorporateOrder(o.id);
                  if (!r.ok) return void toast.error(r.error);
                  router.push("/corporate");
                })
              }
            >
              <Trash2 className="text-muted-foreground" />
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_320px]">
        <div className="grid content-start gap-5">
          <div className="grid gap-x-8 gap-y-3 rounded-xl border bg-card p-5 sm:grid-cols-3">
            <Info label="Company (billed)" value={o.companyName} />
            <Info label="Client / brand" value={o.clientBrand || "—"} />
            <Info label="Contact" value={[o.contactPerson, formatPhone(o.contactPhone)].filter(Boolean).join(" · ") || "—"} />
            <Info label="Item · rate" value={`${o.item} · ${rupees(o.rate)} per piece`} />
            <Info label="Fabric" value={o.fabricCode ? `${o.fabricCode} · ${o.metresPerPiece} m per piece · ${data.totalMetres} m in all` : "— not chosen"} />
            <Info label="Delivery" value={fmtDate(o.deliveryDate) || "—"} />
            <Info label="Embroidered logo" value={o.embroideryCode ? `${o.embroideryCode} · ${data.emb ?? 0} pieces in stock` : "— none"} />
            <Info label="GSTIN" value={o.gstin || "—"} />
            <Info label="Billing address" value={o.billingAddress || "— add it before printing the bill"} />
            {o.remarks && <Info label="Remarks" value={o.remarks} className="sm:col-span-3" />}
          </div>

          {(fabricShort || embShort) && (
            <div className="grid gap-1 rounded-xl border border-warning bg-warning/10 p-4 text-sm" data-testid="stock-warning">
              {fabricShort && (
                <p className="flex gap-2">
                  <TriangleAlert className="size-4 shrink-0 text-warning" /> Fabric {o.fabricCode}: {data.metresToCut} m still to cut, only {data.fabricLeft} m
                  in stock.
                </p>
              )}
              {embShort && (
                <p className="flex gap-2">
                  <TriangleAlert className="size-4 shrink-0 text-warning" /> Embroidered pieces {o.embroideryCode}: {data.piecesToCut} still to cut, only{" "}
                  {data.emb} in stock.
                </p>
              )}
            </div>
          )}
        </div>

        <aside className="grid content-start gap-4">
          <div className="grid gap-3 rounded-xl border bg-card p-5">
            <p className="text-xs text-muted-foreground">Company bill · staff never see an amount</p>
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">Pieces × rate</span>
              <span className="tabular-nums">
                {data.ratePieces} × {rupees(o.rate)}
              </span>
            </div>
            {data.orderBills.map((b) => (
              <div key={b.id} className="flex justify-between gap-2 text-sm" data-testid="order-bill">
                <span className="text-muted-foreground">
                  {b.staffName} ·{" "}
                  <Link href={`/orders/${b.id}`} className="font-mono text-xs underline-offset-2 hover:underline">
                    {b.orderNo}
                  </Link>
                </span>
                <span className="tabular-nums">{rupees(b.due)}</span>
              </div>
            ))}
            {data.logoPieces > 0 && (
              <div className="flex justify-between text-sm" data-testid="logo-line">
                <span className="text-muted-foreground">Embroidered logo</span>
                <span className="tabular-nums">
                  {data.logoPieces} × {rupees(o.logoRate)}
                </span>
              </div>
            )}
            {data.discount > 0 && (
              <div className="flex justify-between text-sm" data-testid="discount-line">
                <span className="text-muted-foreground">Discount{o.discountType === "percent" ? ` (${o.discountValue}%)` : ""}</span>
                <span className="tabular-nums">− {rupees(data.discount, true)}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-sm text-muted-foreground">Total</span>
              <span className="font-display text-xl font-semibold tabular-nums">{rupees(data.total, true)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-sm text-muted-foreground">Received</span>
              <span className="tabular-nums text-success">{rupees(data.received, true)}</span>
            </div>
            <div className="flex items-baseline justify-between border-t pt-3">
              <span className="font-medium">Balance</span>
              <span className={cn("font-display text-2xl font-semibold tabular-nums", data.balance > 0 ? "text-destructive" : "text-success")}>
                {rupees(data.balance, true)}
              </span>
            </div>
            <Button onClick={() => setPay(true)}>
              <CircleDollarSign /> Receive payment
            </Button>
          </div>
          <div className="rounded-xl border bg-card">
            <p className="border-b px-4 py-3 text-sm font-medium">Payments from the company</p>
            {data.payments.length ? (
              <ul className="divide-y">
                {data.payments.map((p) => (
                  <li key={p.id} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <div className="flex-1">
                      <p className="font-medium tabular-nums">{rupees(p.amount, true)}</p>
                      <p className="text-xs text-muted-foreground">
                        {fmtDate(p.date)} · {p.mode}
                        {p.note && ` · ${p.note}`}
                      </p>
                    </div>
                    {isPartner && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Delete payment"
                        onClick={async () => {
                          if (!confirm("Delete this payment?")) return;
                          await deleteCorporatePayment(p.id);
                          router.refresh();
                        }}
                      >
                        <Trash2 className="text-muted-foreground" />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="px-4 py-3 text-sm text-muted-foreground">None yet.</p>
            )}
          </div>
        </aside>
      </div>

      <div className="rounded-xl border bg-card">
        <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
          <p className="font-medium">Staff · ജീവനക്കാർ</p>
          <div className="ml-auto flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={!pendingRows.length} onClick={() => setSendAll(true)}>
              <Send /> Send to all ready ({pendingRows.length})
            </Button>
            <Button size="sm" variant="gold" onClick={() => setStaffDlg({ corporateOrderId: o.id, staffName: "", qty: 1, item: o.item })}>
              <Plus /> Add staff
            </Button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>#</TableHead>
                <TableHead>Name</TableHead>
                <TableHead>Item</TableHead>
                <TableHead>Measured</TableHead>
                <TableHead>Tag</TableHead>
                <TableHead>Status · നില</TableHead>
                <TableHead>Ready / collected</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {staff.length === 0 && (
                <TableRow>
                  <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                    Add each staff member as he comes in — name, phone, then his measurements.
                  </TableCell>
                </TableRow>
              )}
              {staff.map((s) => (
                <TableRow key={s.id} data-testid={`staff-${s.slNo}`}>
                  <TableCell className="text-muted-foreground">{s.slNo}</TableCell>
                  <TableCell className="min-w-40 whitespace-normal">
                    <div className="font-medium">{s.staffName}</div>
                    <div className="text-xs text-muted-foreground">{[formatPhone(s.phone), s.designation].filter(Boolean).join(" · ")}</div>
                    {s.order ? (
                      <div className="mt-1 flex items-center gap-1 text-xs">
                        <Link href={`/orders/${s.order.id}`} className="rounded bg-success/10 px-1.5 py-0.5 font-medium text-success hover:underline">
                          {s.order.orderNo} · company pays {rupees(s.order.due)}
                        </Link>
                        {isPartner && (
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Take ${s.order.orderNo} off the company bill`}
                            title="Take off the company bill"
                            disabled={busy}
                            onClick={() => linkOrder(s.id, null, s.order!.orderNo)}
                          >
                            <Unlink className="text-muted-foreground" />
                          </Button>
                        )}
                      </div>
                    ) : (
                      isPartner &&
                      s.candidates.map((c) => (
                        <Button
                          key={c.id}
                          variant="outline"
                          size="sm"
                          className="mt-1 h-7 text-xs"
                          disabled={busy}
                          onClick={() => linkOrder(s.id, c.id, c.orderNo, c.due)}
                        >
                          <Link2 /> Bill {c.orderNo} ({rupees(c.due)}) to company
                        </Button>
                      ))
                    )}
                  </TableCell>
                  <TableCell className="whitespace-nowrap">
                    {s.item} × {s.qty}
                  </TableCell>
                  <TableCell>
                    <Button variant={s.measuredOn ? "ghost" : "outline"} size="sm" onClick={() => openMeasure(s.wearerId, s.wearerCustomerId)}>
                      <Ruler /> {s.measuredOn ? fmtDate(s.measuredOn) : "Measure"}
                    </Button>
                  </TableCell>
                  <TableCell className="whitespace-nowrap font-mono text-xs">{s.tagNo}</TableCell>
                  <TableCell>
                    <select
                      aria-label={`Status of ${s.staffName}`}
                      className="h-8 rounded-md border bg-background px-1.5 text-sm"
                      value={s.status}
                      disabled={busy}
                      onChange={(e) => changeStatus(s, e.target.value)}
                    >
                      {CO_STAFF_STATUSES.map((x) => (
                        <option key={x} value={x}>
                          {x}
                        </option>
                      ))}
                    </select>
                  </TableCell>
                  <TableCell className="min-w-32 whitespace-normal text-xs">
                    {s.readyOn && <div>Ready {fmtDate(s.readyOn)}</div>}
                    {s.collectedOn && (
                      <div className="text-success">
                        Collected {fmtDate(s.collectedOn)}
                        {s.collectedBy && s.collectedBy !== s.staffName ? ` · by ${s.collectedBy}` : ""}
                      </div>
                    )}
                    {s.readyMessageAt && s.status === "Ready" && <div className="text-muted-foreground">message sent</div>}
                  </TableCell>
                  <TableCell>
                    <div className="flex justify-end gap-1">
                      {s.status === "Ready" && (
                        <>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            aria-label="Send ready message"
                            title="Send ready message (WhatsApp)"
                            onClick={() => sendReady(s)}
                          >
                            <MessageCircle className="text-success" />
                          </Button>
                          <Button variant="ghost" size="icon-sm" aria-label="Mark collected" title="Mark collected" onClick={() => setCollect(s)}>
                            <UserCheck />
                          </Button>
                        </>
                      )}
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Print tag"
                        title="Print tag (60 × 40)"
                        onClick={() => window.open(`/print/corporate-tag/${o.id}?staff=${s.id}`, "_blank")}
                      >
                        <Tag />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Edit staff"
                        onClick={() =>
                          setStaffDlg({
                            id: s.id,
                            corporateOrderId: o.id,
                            staffName: s.staffName,
                            phone: s.phone,
                            designation: s.designation,
                            item: s.item,
                            qty: s.qty,
                            remarks: s.remarks,
                          })
                        }
                      >
                        <Pencil />
                      </Button>
                      {isPartner && (
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label="Remove staff"
                          onClick={() =>
                            confirm(`Remove ${s.staffName} from this order?`) &&
                            start(async () => {
                              const r = await deleteCorporateStaff(s.id);
                              if (!r.ok) return void toast.error(r.error);
                              router.refresh();
                            })
                          }
                        >
                          <Trash2 className="text-muted-foreground" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>

      <StaffDialog
        customers={customers}
        value={staffDlg}
        onClose={() => setStaffDlg(null)}
        onSaved={(r, isNew) => {
          setStaffDlg(null);
          if (isNew) {
            if (r.reused) toast.success(`Found in ${r.foundAs} — his earlier measurements are linked; check them`);
            setMeasureNext(r.wearerId);
          }
          router.refresh();
        }}
      />

      <MeasurementDialog
        open={!!measure}
        onOpenChange={(op) => {
          if (!op) {
            setMeasure(null);
            router.refresh();
          }
        }}
        initial={measure ?? undefined}
        customerTypes={customerTypes}
        fits={fits}
        history={history}
      />

      <CollectDialog staff={collect} onClose={() => setCollect(null)} onDone={() => router.refresh()} />

      <Dialog open={sendAll} onOpenChange={setSendAll}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ready, not collected</DialogTitle>
            <DialogDescription>WhatsApp opens one chat at a time — tap each name. The message goes to that person&apos;s own number.</DialogDescription>
          </DialogHeader>
          <ul className="grid gap-2">
            {pendingRows.map((s) => (
              <li key={s.id} className="flex items-center gap-3 rounded-lg border p-2.5">
                <div className="flex-1">
                  <p className="font-medium">{s.staffName}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatPhone(s.phone) || "no phone"} · {s.tagNo}
                    {s.readyMessageAt ? " · sent before" : ""}
                  </p>
                </div>
                <Button size="sm" variant={s.readyMessageAt ? "outline" : "default"} disabled={!s.phone} onClick={() => sendReady(s)}>
                  <MessageCircle /> Send
                </Button>
              </li>
            ))}
          </ul>
        </DialogContent>
      </Dialog>

      <PayDialog
        open={pay}
        onOpenChange={setPay}
        title={`Payment from ${o.companyName}`}
        description={`${o.orderNo} · balance ${rupees(data.balance, true)}`}
        suggested={Math.max(0, data.balance)}
        modes={modes}
        onSubmit={async (p) => {
          const r = await addCorporatePayment({
            corporateOrderId: o.id,
            date: p.date,
            amount: p.amount,
            mode: p.mode,
            note: [p.note, p.ref].filter(Boolean).join(" · ") || null,
          });
          return r.ok ? { ok: true } : r;
        }}
        onDone={() => router.refresh()}
      />
    </div>
  );
}

function Info({ label, value, className }: { label: string; value: string; className?: string }) {
  return (
    <div className={className}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium">{value}</p>
    </div>
  );
}

function StaffDialog({
  customers,
  value,
  onClose,
  onSaved,
}: {
  customers: Cust[];
  value: CorporateStaffInput | null;
  onClose: () => void;
  onSaved: (r: { wearerId: number | null; customerId: number | null; reused: boolean; foundAs: string | null }, isNew: boolean) => void;
}) {
  const [v, setV] = React.useState<CorporateStaffInput | null>(value);
  const [pending, start] = React.useTransition();
  React.useEffect(() => setV(value), [value]);
  if (!v) return null;
  const set = (p: Partial<CorporateStaffInput>) => setV((o) => (o ? { ...o, ...p } : o));
  return (
    <Dialog open={!!value} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{v.id ? "Edit staff member" : "Add staff member"}</DialogTitle>
          <DialogDescription>His phone number is where the ready message goes — and how next year&apos;s order finds his measurements.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await saveCorporateStaff(v);
              if (!r.ok) return void toast.error(r.error);
              toast.success(`${v.staffName} saved · tag ${r.data.tagNo}`);
              onSaved(r.data, !v.id);
            });
          }}
        >
          {!v.id && (
            <Field label="Already a customer? Find him" ml="കസ്റ്റമർ ലിസ്റ്റിൽ തിരയുക" hint="Type his name or phone. His earlier measurements come with him.">
              <SearchSelect
                allowClear
                value={v.existingCustomerId ? String(v.existingCustomerId) : null}
                placeholder="Search Customers…"
                searchPlaceholder="Name or phone…"
                onChange={(x) => {
                  const cu = customers.find((c) => String(c.id) === x);
                  set(cu ? { existingCustomerId: cu.id, staffName: cu.name, phone: cu.phone } : { existingCustomerId: null });
                }}
                options={customers.map((c) => ({
                  value: String(c.id),
                  label: c.name,
                  sub: [c.code, formatPhone(c.phone), c.place].filter(Boolean).join(" · "),
                  keywords: [c.code, c.phone ?? "", (c.phone ?? "").replace(/^\+91/, "")],
                }))}
              />
            </Field>
          )}
          <Field label="Name" ml="പേര്" required>
            <Input autoFocus value={v.staffName} onChange={(e) => set({ staffName: e.target.value })} />
          </Field>
          <Field label="Phone (WhatsApp)" ml="ഫോൺ">
            <Input inputMode="tel" value={v.phone ?? ""} onChange={(e) => set({ phone: e.target.value })} />
          </Field>
          <Field label="Designation / vehicle no.">
            <Input value={v.designation ?? ""} onChange={(e) => set({ designation: e.target.value })} placeholder="Driver · KL-10-AB-1234" />
          </Field>
          <div className="grid grid-cols-[1fr_90px] gap-3">
            <Field label="Item">
              <Input value={v.item ?? ""} onChange={(e) => set({ item: e.target.value })} />
            </Field>
            <Field label="Qty">
              <Input type="number" min={1} value={v.qty ?? 1} onChange={(e) => set({ qty: Number(e.target.value) })} />
            </Field>
          </div>
          <Field label="Remarks">
            <Input value={v.remarks ?? ""} onChange={(e) => set({ remarks: e.target.value })} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending}>
              {v.id ? "Save" : "Save and measure"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CollectDialog({ staff, onClose, onDone }: { staff: Staff | null; onClose: () => void; onDone: () => void }) {
  const [by, setBy] = React.useState("");
  const [date, setDate] = React.useState(today());
  const [pending, start] = React.useTransition();
  React.useEffect(() => {
    if (staff) {
      setBy(staff.staffName);
      setDate(today());
    }
  }, [staff]);
  if (!staff) return null;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Collected — {staff.staffName}</DialogTitle>
          <DialogDescription>
            {staff.item} × {staff.qty} · tag {staff.tagNo}
          </DialogDescription>
        </DialogHeader>
        <Field label="Collected by" ml="ആര് വാങ്ങി" hint="Change it if someone else came for him">
          <Input value={by} onChange={(e) => setBy(e.target.value)} />
        </Field>
        <Field label="Date">
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await setCorporateStaffStatus({ staffId: staff.id, status: "Collected", collectedBy: by, date });
                if (!r.ok) return void toast.error(r.error);
                r.data.warnings.forEach((w) => toast.warning(w));
                toast.success(`${staff.staffName}: collected`);
                onClose();
                onDone();
              })
            }
          >
            <UserCheck /> Mark collected
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

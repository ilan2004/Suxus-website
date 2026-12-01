"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { decideMoqException, recordMoqAgreement, voidMoqException } from "@/lib/actions/procurement";
import { fmtDate, today } from "@/lib/utils";

type Ex = { id: number; status: string; agreedMetres: number; moqMetres: number; supplierAgreedBy: string; supplierAgreedVia: string; supplierAgreedOn: string; supplierEvidence: string; ownerDecidedBy: string | null; ownerNote: string | null; poId: number | null };

/**
 * Below MOQ: the order is BLOCKED unless (1) the supplier explicitly agreed to supply less — recorded here with evidence — AND (2) the owner approved.
 * Owner / partner record the supplier's agreement; only the owner approves.
 */
export function ExceptionBox({ requestId, unit, exceptions, canRecord, isOwner, afterPo = false }: { requestId: number; afterPo?: boolean; unit: { label: string; moq: number; metres: number; shortBy: number }; exceptions: Ex[]; canRecord: boolean; isOwner: boolean }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const open = exceptions.find((e) => e.status === "agreement_recorded" || e.status === "approved");
  const [f, setF] = React.useState({ metres: String(unit.metres), by: "", via: "WhatsApp", on: today(), evidence: "" });
  const [note, setNote] = React.useState("");
  const [why, setWhy] = React.useState("");
  const [cust, setCust] = React.useState(false);
  const run = (fn: () => Promise<{ ok: boolean }>, done: string) => start(async () => { const r = (await fn()) as { ok: boolean; error?: string }; if (!r.ok) return void toast.error(r.error); toast.success(done); router.refresh(); });
  return (
    <div className="grid gap-2 rounded-lg border border-warning/60 p-3" data-testid="exception-box">
      <p className="font-medium text-warning">{unit.shortBy > 0 && afterPo ? `MOQ at risk — a purchase order exists but only ${unit.metres} m of the ${unit.moq} m MOQ is committed (${unit.shortBy} m short). The order cannot be closed until this is resolved.` : unit.shortBy > 0 ? `Below MOQ — an order of ${unit.metres} m of ${unit.moq} m is blocked` : `A purchase order exists — reducing ${unit.label} below its ${unit.moq} m MOQ (cancelling a request, taking back the customer OK) is blocked`}</p>
      {open ? (
        <div className="grid gap-1 text-sm" data-testid="exception-state">
          <p>Supplier agreed to supply <b>{open.agreedMetres} m</b> (MOQ {open.moqMetres} m) — {open.supplierAgreedBy}, {open.supplierAgreedVia}, {fmtDate(open.supplierAgreedOn)}.</p>
          <p className="text-xs text-muted-foreground">Evidence: {open.supplierEvidence}</p>
          <p data-testid="exception-status">{open.status === "approved" ? <b className="text-success">Owner approved ({open.ownerDecidedBy}) — the order may be placed for at least {open.agreedMetres} m</b> : <b className="text-warning">Supplier agreement recorded — waiting for the OWNER&apos;s approval</b>}</p>
          {isOwner && open.status === "agreement_recorded" && !open.poId && (
            <div className="grid gap-1">
              <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={afterPo ? "Owner's reason (required to approve or reject)" : "Owner's note (required to reject)"} className="h-9 rounded-md border bg-background px-2" data-testid="owner-note" />
              <div className="grid grid-cols-2 gap-2">
                <Button disabled={pending} onClick={() => run(() => decideMoqException({ id: open.id, approve: true, note }), "Approved by the owner")} data-testid="owner-approve">Owner approves</Button>
                <Button variant="outline" disabled={pending} onClick={() => run(() => decideMoqException({ id: open.id, approve: false, note }), "Rejected")} data-testid="owner-reject">Reject</Button>
              </div>
            </div>
          )}
          {isOwner && !open.poId && <Button variant="outline" size="sm" disabled={pending} onClick={() => run(() => voidMoqException({ id: open.id, reason: note || "Withdrawn by the owner" }), "Withdrawn")} data-testid="owner-void">Withdraw</Button>}
          {!isOwner && open.status === "agreement_recorded" && <p className="text-xs text-muted-foreground">Only the owner can approve.</p>}
        </div>
      ) : canRecord ? (
        <div className="grid gap-2 text-sm" data-testid="agreement-form">
          <p className="text-xs text-muted-foreground">Record the supplier&apos;s explicit agreement to supply below the MOQ. The owner must also approve before the order can be placed.</p>
          <div className="grid grid-cols-2 gap-2">
            <label className="grid gap-1"><span className="text-xs">Metres the supplier agreed to supply</span><input inputMode="decimal" value={f.metres} onChange={(e) => setF({ ...f, metres: e.target.value })} className="h-9 rounded-md border bg-background px-2" data-testid="ag-metres" /></label>
            <label className="grid gap-1"><span className="text-xs">Who at the supplier</span><input value={f.by} onChange={(e) => setF({ ...f, by: e.target.value })} className="h-9 rounded-md border bg-background px-2" data-testid="ag-by" /></label>
            <label className="grid gap-1"><span className="text-xs">How</span><select value={f.via} onChange={(e) => setF({ ...f, via: e.target.value })} className="h-9 rounded-md border bg-background px-2" data-testid="ag-via">{["WhatsApp", "Phone", "Email", "Visit"].map((v) => <option key={v}>{v}</option>)}</select></label>
            <label className="grid gap-1"><span className="text-xs">Date</span><input type="date" value={f.on} max={today()} onChange={(e) => setF({ ...f, on: e.target.value })} className="h-9 rounded-md border bg-background px-2" data-testid="ag-on" /></label>
          </div>
          <label className="grid gap-1"><span className="text-xs">Evidence — the supplier&apos;s words / message reference</span><textarea value={f.evidence} onChange={(e) => setF({ ...f, evidence: e.target.value })} className="min-h-16 rounded-md border bg-background p-2" data-testid="ag-evidence" /></label>
          {afterPo && (
            <div className="grid gap-2 rounded-md border border-dashed p-2" data-testid="ag-afterpo">
              <label className="grid gap-1"><span className="text-xs">Why the order goes ahead below MOQ (required)</span><input value={why} onChange={(e) => setWhy(e.target.value)} className="h-9 rounded-md border bg-background px-2" data-testid="ag-reason" /></label>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={cust} onChange={(e) => setCust(e.target.checked)} data-testid="ag-customer" /> The customer was told and re-approved the reduced quantity</label>
            </div>
          )}
          <Button disabled={pending} data-testid="ag-save" onClick={() => run(() => recordMoqAgreement({ requestId, agreedMetres: Number(f.metres), agreedBy: f.by, via: f.via as "WhatsApp", on: f.on, evidence: f.evidence, ...(afterPo ? { reason: why, customerReapproved: cust } : {}) }), "Supplier's agreement recorded — waiting for the owner")}>Record the supplier&apos;s agreement</Button>
        </div>
      ) : <p className="text-xs text-muted-foreground">Order the MOQ quantity, or ask the owner / a partner to record the supplier&apos;s agreement.</p>}
      {exceptions.filter((e) => e !== open).length > 0 && <p className="text-xs text-muted-foreground">Earlier: {exceptions.filter((e) => e !== open).map((e) => `#${e.id} ${e.status}`).join(", ")}</p>}
    </div>
  );
}

"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cancelRequest, createPo, recordSupplierAnswer, setCustomerApproval, updateRequestMetres } from "@/lib/actions/procurement";
import { addDays, cn, rupees, today } from "@/lib/utils";
import type { Stage } from "@/lib/procurement";

type R = { id: number; reqNo: string; stage: Stage; status: string; metres: number; availableMtr: number | null; supplierRate?: number | null; sellingRate?: number | null; leadDays: number | null; moqMtr: number | null; supplierRef: string | null; poId: number | null; approved: boolean; approvedMetres: number | null; version: number; confirmedDays: number | null; canCancel: boolean };
const ANSWERS = [
  { k: "available", en: "Available", ml: "ഉണ്ട്", cls: "border-success bg-success/10" },
  { k: "partial", en: "Part only", ml: "കുറച്ച്", cls: "border-warning bg-warning/10" },
  { k: "not_available", en: "Not available", ml: "ഇല്ല", cls: "border-destructive bg-destructive/10" },
  { k: "pending", en: "No answer yet", ml: "മറുപടി ഇല്ല", cls: "border-border bg-muted" },
] as const;

/** The steps a person takes on a request: the supplier's answer, the customer's OK, the purchase order, receipt. */
export function RequestActions({ r, prices }: { r: R; prices: boolean }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) =>
    start(async () => {
      const res = await fn();
      if (!res.ok) return void toast.error((res as { error: string }).error);
      toast.success(done);
      router.refresh();
    });
  const open = r.stage !== "cancelled" && !r.poId;
  // the supplier may change what it confirms even after the order is placed (not once received): the impact is assessed on the server
  const canAnswer = r.stage !== "cancelled" && r.stage !== "received";
  // supplier's answer
  const [ans, setAns] = React.useState<string>(r.status === "cancelled" ? "pending" : r.status);
  const [mtr, setMtr] = React.useState(r.availableMtr != null ? String(r.availableMtr) : String(r.metres));
  const [rate, setRate] = React.useState(r.supplierRate != null ? String(r.supplierRate) : "");
  const [moq, setMoq] = React.useState(r.moqMtr != null ? String(r.moqMtr) : "");
  const [lead, setLead] = React.useState(r.leadDays != null ? String(r.leadDays) : "");
  const [ref, setRef] = React.useState(r.supplierRef ?? "");
  const [via, setVia] = React.useState("WhatsApp");
  const [anote, setAnote] = React.useState("");
  // customer
  const [sell, setSell] = React.useState(r.sellingRate != null ? String(r.sellingRate) : "");
  const [cnote, setCnote] = React.useState("");
  const maxApprove = Math.min(r.metres, r.availableMtr ?? r.metres);
  const [appM, setAppM] = React.useState(String(r.approvedMetres ?? maxApprove));
  const [newM, setNewM] = React.useState(String(r.metres));
  const [mreason, setMreason] = React.useState("");
  // PO
  const [exp, setExp] = React.useState(addDays(today(), r.leadDays ?? 3));
  const [reason, setReason] = React.useState("");
  const n = (s: string) => (s.trim() === "" ? null : Number(s));
  const stale = (r.confirmedDays ?? 0) > 3;

  return (
    <aside className="grid content-start gap-4">
      {canAnswer && (
        <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm" data-testid="answer-box">
          <h2 className="font-semibold">Supplier&apos;s answer <span className="ml">സപ്ലയർ എന്ത് പറഞ്ഞു?</span></h2>
          <div className="grid grid-cols-2 gap-2">
            {ANSWERS.map((a) => (
              <button key={a.k} type="button" onClick={() => setAns(a.k)} className={cn("h-14 rounded-lg border-2 text-base font-semibold", ans === a.k ? a.cls : "border-border bg-background text-muted-foreground")} data-testid={`ans-${a.k}`}>
                {a.en} <span className="ml block text-xs font-normal">{a.ml}</span>
              </button>
            ))}
          </div>
          {(ans === "available" || ans === "partial") && (
            <div className="grid grid-cols-2 gap-2">
              <label className="grid gap-1"><span className="text-xs">Metres the supplier has</span><input inputMode="decimal" value={mtr} onChange={(e) => setMtr(e.target.value)} className="h-10 rounded-md border bg-background px-2" data-testid="ans-mtr" /></label>
              {prices && !r.poId && <label className="grid gap-1"><span className="text-xs">Supplier rate ₹/m</span><input inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} className="h-10 rounded-md border bg-background px-2" data-testid="ans-rate" /></label>}
              <label className="grid gap-1"><span className="text-xs">Delivery days</span><input inputMode="numeric" value={lead} onChange={(e) => setLead(e.target.value)} className="h-10 rounded-md border bg-background px-2" data-testid="ans-lead" /></label>
              <label className="grid gap-1"><span className="text-xs">Minimum order m (if any)</span><input inputMode="decimal" value={moq} onChange={(e) => setMoq(e.target.value)} className="h-10 rounded-md border bg-background px-2" /></label>
              <label className="col-span-2 grid gap-1"><span className="text-xs">Supplier&apos;s reference / person (optional)</span><input value={ref} onChange={(e) => setRef(e.target.value)} className="h-10 rounded-md border bg-background px-2" /></label>
            </div>
          )}
          <div className="flex flex-wrap gap-1">
            {["Phone", "WhatsApp", "Visit"].map((v) => (
              <button key={v} type="button" onClick={() => setVia(v)} className={cn("rounded-full border px-3 py-1", via === v && "bg-primary text-primary-foreground")}>{v}</button>
            ))}
          </div>
          <input value={anote} onChange={(e) => setAnote(e.target.value)} placeholder="Note (optional) — owner / partners only; never write prices" className="h-10 rounded-md border bg-background px-2" />
          <Button
            disabled={pending}
            data-testid="save-answer"
            onClick={() =>
              run(
                () => recordSupplierAnswer({ id: r.id, status: ans as "pending", availableMtr: ans === "available" || ans === "partial" ? n(mtr) : null, supplierRate: prices && !r.poId && (ans === "available" || ans === "partial") ? n(rate) : undefined, moqMtr: n(moq), leadDays: n(lead), supplierRef: ref || undefined, via, note: anote || undefined, version: r.version }),
                "Supplier's answer saved",
              )
            }
          >
            {pending && <Loader2 className="animate-spin" />} Save the answer
          </Button>
        </section>
      )}

      {prices && open && (r.status === "available" || r.status === "partial") && (
        <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm" data-testid="customer-box">
          <h2 className="font-semibold">Customer&apos;s price & OK <span className="ml">കസ്റ്റമറുടെ സമ്മതം</span></h2>
          {stale && <p className="text-warning">The supplier&apos;s answer is {r.confirmedDays} days old — ask again first.</p>}
          <label className="grid gap-1"><span className="text-xs">Selling rate to the customer ₹/m</span><input inputMode="decimal" value={sell} onChange={(e) => setSell(e.target.value)} className="h-10 rounded-md border bg-background px-2" data-testid="sell-rate" /></label>
          <label className="grid gap-1"><span className="text-xs">Metres the customer approved (at most {maxApprove} m)</span><input inputMode="decimal" value={appM} onChange={(e) => setAppM(e.target.value)} className="h-10 rounded-md border bg-background px-2" data-testid="approve-metres" /></label>
          {r.supplierRate != null && n(sell) != null && n(appM) != null && <p className="text-xs text-muted-foreground">Supplier {rupees(r.supplierRate)}/m · margin {rupees(n(sell)! - r.supplierRate)}/m · customer pays {rupees(n(sell)! * n(appM)!)} for {n(appM)} m</p>}
          {r.approved && <p className="text-xs text-warning">Already approved for {r.approvedMetres} m. Approving a different quantity or rate withdraws that approval and records a new one (the old one stays in the history).</p>}
          <input value={cnote} onChange={(e) => setCnote(e.target.value)} placeholder="How / when the customer agreed (optional)" className="h-10 rounded-md border bg-background px-2" />
          <div className="grid grid-cols-2 gap-2">
            <Button disabled={pending || !(n(sell) ?? 0)} onClick={() => run(() => setCustomerApproval({ id: r.id, sellingRate: n(sell)!, metres: n(appM), approved: true, note: cnote || undefined, version: r.version }), "Customer approved")} data-testid="cust-approve">Customer approved</Button>
            <Button variant="outline" disabled={pending || !(n(sell) ?? 0)} onClick={() => run(() => setCustomerApproval({ id: r.id, sellingRate: n(sell)!, approved: false, note: cnote || undefined, version: r.version }), "Saved — not approved")} data-testid="cust-not">Not yet / No</Button>
          </div>
        </section>
      )}

      {prices && open && r.approved && (
        <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm" data-testid="po-box">
          <h2 className="font-semibold">Purchase order <span className="ml">സപ്ലയർക്ക് ഓർഡർ</span></h2>
          <p>{Math.min(r.approvedMetres ?? r.metres, r.availableMtr ?? r.metres)} m @ {r.supplierRate != null ? rupees(r.supplierRate) : "—"}/m</p>
          <label className="grid gap-1"><span className="text-xs">Expected delivery</span><input type="date" value={exp} min={today()} onChange={(e) => setExp(e.target.value)} className="h-10 rounded-md border bg-background px-2" data-testid="po-date" /></label>
          <Button
            disabled={pending}
            data-testid="place-po"
            onClick={() =>
              start(async () => {
                const res = await createPo({ requestIds: [r.id], expectedDate: exp, versions: { [String(r.id)]: r.version } });
                if (!res.ok) return void toast.error(res.error);
                toast.success(`${res.data.poNo} placed`);
                router.push(`/procurement/pos/${res.data.id}`);
              })
            }
          >
            Place purchase order
          </Button>
          <p className="text-xs text-muted-foreground">Several fabrics from the same supplier? Use &quot;Order together&quot; on the Customer-approved list.</p>
        </section>
      )}

      {r.stage === "ordered" && r.poId && (
        <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm">
          <h2 className="font-semibold">Fabric arrived? <span className="ml">തുണി എത്തിയോ?</span></h2>
          <a href={`/procurement/pos/${r.poId}`} className="inline-flex h-9 items-center justify-center rounded-md border px-3" data-testid="go-po">Record what arrived on the purchase order</a>
          <p className="text-xs text-muted-foreground">Staff record the metres that arrived; the owner / partner confirms the receipt. Not added to shop stock.</p>
        </section>
      )}

      {open && (
        <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm" data-testid="metres-box">
          <h2 className="font-semibold">Change the metres</h2>
          {r.approved && <p className="text-xs text-warning">The customer has approved this request — changing the metres withdraws the approval (kept in the history) and the customer must approve again.{prices ? "" : " Only the owner or a partner can do this."}</p>}
          <div className="grid grid-cols-[110px_1fr] gap-2">
            <input inputMode="decimal" value={newM} onChange={(e) => setNewM(e.target.value)} className="h-10 rounded-md border bg-background px-2" data-testid="new-metres" />
            <input value={mreason} onChange={(e) => setMreason(e.target.value)} placeholder="Why" className="h-10 rounded-md border bg-background px-2" data-testid="metres-reason" />
          </div>
          <Button variant="outline" disabled={pending || mreason.trim().length < 5 || !(n(newM) ?? 0) || n(newM) === r.metres} onClick={() => run(() => updateRequestMetres({ id: r.id, metres: n(newM)!, reason: mreason, version: r.version }), "Metres changed")} data-testid="change-metres">Change metres</Button>
        </section>
      )}

      {open && (
        <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm">
          <h2 className="font-semibold">Cancel this request</h2>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why (customer chose another fabric …) — required" className="h-10 rounded-md border bg-background px-2" data-testid="cancel-reason" />
          {!r.canCancel && <p className="text-xs text-muted-foreground" data-testid="cancel-note">The customer has approved this request — only the owner or a partner can cancel it.</p>}
          <Button variant="outline" disabled={pending || reason.trim().length < 5 || !r.canCancel} onClick={() => run(() => cancelRequest({ id: r.id, reason, version: r.version }), "Cancelled")} data-testid="cancel">Cancel request</Button>
        </section>
      )}
    </aside>
  );
}

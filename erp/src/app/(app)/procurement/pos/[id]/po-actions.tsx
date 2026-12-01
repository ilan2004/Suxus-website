"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { amendPoLine, cancelPo, confirmReceipt, recordReceipt } from "@/lib/actions/procurement";
import { today } from "@/lib/utils";

type Line = { id: number; fabricCode: string; metres: number; receivedMetres: number; shortfall: number | null };

/** Print, record what arrived (anyone), confirm the receipt / amend / cancel (owner & partner only — the buttons are only for them, the server checks again). */
export function PoActions({ id, status, prices, version, lines }: { id: number; status: string; prices: boolean; version: number; lines: Line[] }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [date, setDate] = React.useState(today());
  const [reason, setReason] = React.useState("");
  const [cReason, setCReason] = React.useState("");
  const [got, setGot] = React.useState<Record<number, string>>({});
  const [amend, setAmend] = React.useState<Record<number, { m: string; via: string; why: string; ok: boolean }>>({});
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, msg: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error((r as { error: string }).error);
      toast.success(msg);
      router.refresh();
    });
  const entered = lines.filter((l) => Number(got[l.id]) > 0);
  return (
    <aside className="grid gap-3">
      <Button variant="outline" onClick={() => window.print()}><Printer /> Print for the supplier</Button>
      {status === "placed" && (
        <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm" data-testid="receipt-box">
          <h2 className="font-semibold">What arrived <span className="ml">തുണി എത്തി</span></h2>
          <p className="text-xs text-muted-foreground">Anyone can record the metres that arrived (each delivery is kept). The owner / partner confirms the receipt.</p>
          {lines.map((l) => (
            <label key={l.id} className="grid grid-cols-[1fr_90px] items-center gap-2">
              <span>{l.fabricCode} <span className="text-xs text-muted-foreground">ordered {l.metres} m · recorded {l.receivedMetres} m</span></span>
              <input inputMode="decimal" placeholder="m" value={got[l.id] ?? ""} onChange={(e) => setGot({ ...got, [l.id]: e.target.value })} className="h-9 rounded-md border bg-background px-2" data-testid={`got-${l.id}`} />
            </label>
          ))}
          <Button disabled={pending || !entered.length} onClick={() => run(async () => { const r = await recordReceipt({ id, lines: entered.map((l) => ({ lineId: l.id, metres: Number(got[l.id]) })) }); if (r.ok) setGot({}); return r; }, "Recorded")} data-testid="record-receipt">Record what arrived</Button>
        </section>
      )}
      {status === "placed" && prices && (
        <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm" data-testid="confirm-box">
          <h2 className="font-semibold">Confirm the receipt <span className="ml">സ്ഥിരീകരിക്കുക</span></h2>
          <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} className="h-10 rounded-md border bg-background px-2" />
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason, if what arrived differs from the order" className="h-10 rounded-md border bg-background px-2" data-testid="confirm-reason" />
          <Button disabled={pending} onClick={() => run(() => confirmReceipt({ id, date, reason: reason || undefined, version }), "Receipt confirmed")} data-testid="po-receive">Confirm receipt</Button>
          <p className="text-xs text-muted-foreground">Only now do the customers&apos; requests become &quot;received&quot;. Not added to shop stock.</p>
        </section>
      )}
      {status === "placed" && prices && lines.some((l) => l.shortfall != null) && (
        <section className="grid gap-2 rounded-xl border-2 border-destructive/60 bg-card p-4 text-sm" data-testid="amend-box">
          <h2 className="font-semibold text-destructive">Supplier cut the quantity — reduce the order</h2>
          <p className="text-xs text-muted-foreground">Needs the supplier&apos;s re-confirmation, the customer&apos;s re-approval of the reduced quantity and a reason. Or cancel the purchase order below.</p>
          {lines.filter((l) => l.shortfall != null).map((l) => {
            const a = amend[l.id] ?? { m: "", via: "WhatsApp", why: "", ok: false };
            const set = (x: Partial<typeof a>) => setAmend({ ...amend, [l.id]: { ...a, ...x } });
            return (
              <div key={l.id} className="grid gap-1 rounded-md border p-2" data-testid={`amend-${l.id}`}>
                <p className="font-medium">{l.fabricCode}: ordered {l.metres} m · {l.shortfall} m short</p>
                <div className="grid grid-cols-2 gap-1">
                  <input inputMode="decimal" placeholder="New metres" value={a.m} onChange={(e) => set({ m: e.target.value })} className="h-9 rounded-md border bg-background px-2" data-testid={`amend-m-${l.id}`} />
                  <select value={a.via} onChange={(e) => set({ via: e.target.value })} className="h-9 rounded-md border bg-background px-2">{["WhatsApp", "Phone", "Email", "Visit"].map((v) => <option key={v}>{v}</option>)}</select>
                </div>
                <input placeholder="Why / what the supplier said" value={a.why} onChange={(e) => set({ why: e.target.value })} className="h-9 rounded-md border bg-background px-2" data-testid={`amend-why-${l.id}`} />
                <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={a.ok} onChange={(e) => set({ ok: e.target.checked })} data-testid={`amend-ok-${l.id}`} /> The supplier re-confirmed this quantity and the customer re-approved it</label>
                <Button variant="outline" disabled={pending || !a.ok || !(Number(a.m) > 0) || a.why.trim().length < 5} onClick={() => run(() => amendPoLine({ lineId: l.id, metres: Number(a.m), via: a.via as "WhatsApp", reason: a.why, customerReapproved: true, version }), "Ordered quantity reduced")} data-testid={`amend-go-${l.id}`}>Reduce the order</Button>
              </div>
            );
          })}
        </section>
      )}
      {status === "placed" && prices && (
        <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm">
          <h2 className="font-semibold">Cancel the purchase order</h2>
          <input value={cReason} onChange={(e) => setCReason(e.target.value)} placeholder="Why (required)" className="h-10 rounded-md border bg-background px-2" data-testid="po-cancel-reason" />
          <Button variant="outline" disabled={pending || cReason.trim().length < 5} onClick={() => run(() => cancelPo({ id, reason: cReason, version }), "Cancelled")} data-testid="po-cancel">Cancel PO</Button>
        </section>
      )}
    </aside>
  );
}

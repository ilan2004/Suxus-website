"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Printer } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { cancelPo, receivePo } from "@/lib/actions/procurement";
import { today } from "@/lib/utils";

export function PoActions({ id, status, prices }: { id: number; status: string; prices: boolean }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [date, setDate] = React.useState(today());
  const [reason, setReason] = React.useState("");
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, msg: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return void toast.error((r as { error: string }).error);
      toast.success(msg);
      router.refresh();
    });
  return (
    <aside className="grid gap-3">
      <Button variant="outline" onClick={() => window.print()}><Printer /> Print for the supplier</Button>
      {status === "placed" && (
        <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm">
          <h2 className="font-semibold">Fabric received <span className="ml">തുണി എത്തി</span></h2>
          <input type="date" value={date} max={today()} onChange={(e) => setDate(e.target.value)} className="h-10 rounded-md border bg-background px-2" />
          <Button disabled={pending} onClick={() => run(() => receivePo({ id, date }), "Received")} data-testid="po-receive">Mark received</Button>
          <p className="text-xs text-muted-foreground">For the customers&apos; orders on this PO — not added to shop stock.</p>
        </section>
      )}
      {status === "placed" && prices && (
        <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm">
          <h2 className="font-semibold">Cancel the purchase order</h2>
          <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why" className="h-10 rounded-md border bg-background px-2" data-testid="po-cancel-reason" />
          <Button variant="outline" disabled={pending || !reason.trim()} onClick={() => run(() => cancelPo({ id, reason }), "Cancelled")} data-testid="po-cancel">Cancel PO</Button>
        </section>
      )}
    </aside>
  );
}

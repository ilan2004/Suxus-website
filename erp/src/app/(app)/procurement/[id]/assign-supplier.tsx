"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { assignRequestSupplier } from "@/lib/actions/procurement";

/** A request with no supplier cannot be ordered: the owner / partner picks one from the Suppliers list. */
export function AssignSupplier({ id, suppliers }: { id: number; suppliers: { id: number; name: string }[] }) {
  const router = useRouter();
  const [sid, setSid] = React.useState("");
  const [pending, start] = React.useTransition();
  return (
    <section className="grid gap-2 rounded-xl border border-warning/50 bg-card p-4 text-sm" data-testid="assign-supplier-box">
      <h2 className="font-semibold">Supplier not assigned <span className="ml">സപ്ലയർ നിശ്ചയിച്ചിട്ടില്ല</span></h2>
      <p className="text-xs text-muted-foreground">This request cannot be ordered until a supplier from the Suppliers list is chosen.</p>
      <select value={sid} onChange={(e) => setSid(e.target.value)} className="h-10 rounded-md border bg-background px-2" data-testid="assign-supplier-select">
        <option value="">Choose the supplier…</option>
        {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <Button disabled={!sid || pending} data-testid="assign-supplier" onClick={() => start(async () => { const r = await assignRequestSupplier({ id, supplierId: Number(sid) }); if (!r.ok) return void toast.error(r.error); toast.success("Supplier assigned"); router.refresh(); })}>Assign supplier</Button>
    </section>
  );
}

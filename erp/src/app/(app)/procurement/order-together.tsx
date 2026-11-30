"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createPo } from "@/lib/actions/procurement";
import { addDays, rupees, today } from "@/lib/utils";

/** Customer-approved requests: tick those of one supplier and place one purchase order for them. */
export function OrderTogether({ rows }: { rows: { id: number; reqNo: string; supplierName: string; fabricCode: string; metres: number; rate: number | null; leadDays: number | null }[] }) {
  const router = useRouter();
  const [picked, setPicked] = React.useState<number[]>([]);
  const chosen = rows.filter((r) => picked.includes(r.id));
  const lead = Math.max(0, ...chosen.map((r) => r.leadDays ?? 0));
  const [date, setDate] = React.useState("");
  const [pending, start] = React.useTransition();
  const total = chosen.reduce((a, r) => a + r.metres * (r.rate ?? 0), 0);
  return (
    <div className="grid gap-2 rounded-xl border bg-card p-3 text-sm" data-testid="order-together">
      <p className="font-medium">Order together — one purchase order per supplier</p>
      <div className="grid gap-1">
        {rows.map((r) => (
          <label key={r.id} className="flex items-center gap-2">
            <input type="checkbox" checked={picked.includes(r.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, r.id] : picked.filter((x) => x !== r.id))} data-testid={`tick-${r.reqNo}`} />
            <span className="font-mono text-xs">{r.reqNo}</span> {r.fabricCode} · {r.metres} m · {r.supplierName} {r.rate != null && <span className="text-muted-foreground">@ {rupees(r.rate)}/m</span>}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1">
          <span className="text-xs text-muted-foreground">Expected delivery</span>
          <input type="date" value={date || addDays(today(), lead || 3)} min={today()} onChange={(e) => setDate(e.target.value)} className="h-9 rounded-md border bg-background px-2" data-testid="together-date" />
        </label>
        <Button
          disabled={!chosen.length || pending}
          data-testid="together-place"
          onClick={() =>
            start(async () => {
              const r = await createPo({ requestIds: picked, expectedDate: date || addDays(today(), lead || 3) });
              if (!r.ok) return void toast.error(r.error);
              toast.success(`${r.data.poNo} placed`);
              router.push(`/procurement/pos/${r.data.id}`);
            })
          }
        >
          Place purchase order ({chosen.length}) {total ? `· ${rupees(total)}` : ""}
        </Button>
      </div>
    </div>
  );
}

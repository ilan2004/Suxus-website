"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createPo } from "@/lib/actions/procurement";
import { PO_INSTRUCTIONS } from "@/lib/procurement-rules";
import { addDays, rupees, today } from "@/lib/utils";

/** Customer-approved requests: tick those of one supplier and place one purchase order for them. */
type Row = { id: number; reqNo: string; supplierId: number | null; supplierName: string; groupKey: string | null; groupLabel: string; school: boolean; fabricCode: string; quality: string | null; metres: number; rate: number | null; leadDays: number | null; version: number };

/** One purchase order = one supplier + ONE order group (one school Bulk Order / one individual order): other groups are disabled once one is ticked. */
export function OrderTogether({ rows, lotMoq }: { rows: Row[]; lotMoq: Record<string, { blocked: boolean; lines: string[] }> }) {
  const router = useRouter();
  const [picked, setPicked] = React.useState<number[]>([]);
  const chosen = rows.filter((r) => picked.includes(r.id));
  const lead = Math.max(0, ...chosen.map((r) => r.leadDays ?? 0));
  const [date, setDate] = React.useState("");
  const [ins, setIns] = React.useState<string[]>([]);
  const [pending, start] = React.useTransition();
  const total = chosen.reduce((a, r) => a + r.metres * (r.rate ?? 0), 0);
  return (
    <div className="grid gap-2 rounded-xl border bg-card p-3 text-sm" data-testid="order-together">
      <p className="font-medium">Order together — one purchase order per supplier and per order group <span className="text-xs font-normal text-muted-foreground">(different schools / orders are never combined)</span></p>
      {(() => {
        const first = chosen[0];
        const sameLot = (r: Row) => !first || (r.supplierId === first.supplierId && r.groupKey === first.groupKey);
        const lots = new Map<string, Row[]>();
        for (const r of rows) { const k = `${r.supplierId ?? "none"}|${r.groupKey}`; lots.set(k, [...(lots.get(k) ?? []), r]); }
        return (
          <div className="grid gap-2">
            {[...lots.values()].map((rs) => (
              <div key={`${rs[0].supplierId}|${rs[0].groupKey}`} className="grid gap-1 rounded-lg border p-2" data-testid="together-lot" data-group={rs[0].groupKey}>
                <p className="text-xs font-semibold">{rs[0].school ? "School order" : "Individual order"} · {rs[0].groupLabel} <span className="font-normal text-muted-foreground">· {rs[0].supplierId == null ? "Supplier not assigned" : rs[0].supplierName}</span></p>
                {lotMoq[`${rs[0].supplierId ?? "none"}|${rs[0].groupKey}`] && (
                  <p className={`text-xs ${lotMoq[`${rs[0].supplierId ?? "none"}|${rs[0].groupKey}`].blocked ? "text-warning" : "text-success"}`} data-testid="lot-moq" data-blocked={lotMoq[`${rs[0].supplierId ?? "none"}|${rs[0].groupKey}`].blocked ? "1" : "0"}>
                    {lotMoq[`${rs[0].supplierId ?? "none"}|${rs[0].groupKey}`].lines.join(" · ") || "No quantity committed yet"}
                  </p>
                )}
                {rs.map((r) => (
                  <label key={r.id} className={`flex items-center gap-2 ${sameLot(r) ? "" : "opacity-40"}`}>
                    <input type="checkbox" checked={picked.includes(r.id)} disabled={!sameLot(r)} onChange={(e) => setPicked(e.target.checked ? [...picked, r.id] : picked.filter((x) => x !== r.id))} data-testid={`tick-${r.reqNo}`} />
                    <span className="font-mono text-xs">{r.reqNo}</span> {r.fabricCode}{r.quality ? ` · ${r.quality}` : ""} · {r.metres} m {r.rate != null && <span className="text-muted-foreground">@ {rupees(r.rate)}/m</span>}
                  </label>
                ))}
              </div>
            ))}
          </div>
        );
      })()}
      <div className="grid gap-1 text-xs" data-testid="po-instructions-pick">
        <span className="text-muted-foreground">Instructions printed on the supplier&apos;s order (fixed choices — no free text)</span>
        {PO_INSTRUCTIONS.map((i) => <label key={i.code} className="flex items-center gap-2"><input type="checkbox" checked={ins.includes(i.code)} onChange={(e) => setIns(e.target.checked ? [...ins, i.code] : ins.filter((x) => x !== i.code))} data-testid={`ins-${i.code}`} /> {i.text}</label>)}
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
              const r = await createPo({ requestIds: picked, expectedDate: date || addDays(today(), lead || 3), instructions: ins as never, versions: Object.fromEntries(chosen.map((r) => [String(r.id), r.version])) });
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

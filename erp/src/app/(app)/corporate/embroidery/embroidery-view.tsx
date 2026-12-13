"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Field } from "@/components/app/field";
import { addEmbroideryBatch, deleteEmbroideryBatch } from "@/lib/actions/corporate";
import { EMB_COST, EMB_SUPPLIER } from "@/lib/corporate";
import { fmtDate, rupees, today } from "@/lib/utils";

type Row = {
  id: number;
  date: string;
  designCode: string;
  qtyReceived: number;
  rate: number;
  supplier: string | null;
  qtyUsed: number;
  balance: number;
  remarks: string | null;
};

export function EmbroideryView({ rows, isPartner }: { rows: Row[]; isPartner: boolean }) {
  const router = useRouter();
  const [open, setOpen] = React.useState(false);
  const [v, setV] = React.useState({ date: today(), designCode: rows[0]?.designCode ?? "", qtyReceived: 10, rate: EMB_COST, supplier: EMB_SUPPLIER, remarks: "" });
  const [pending, start] = React.useTransition();
  const byDesign = Object.entries(rows.reduce<Record<string, number>>((a, r) => ((a[r.designCode] = (a[r.designCode] ?? 0) + r.balance), a), {}));
  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-2">
        {byDesign.map(([d, n]) => (
          <span key={d} className="rounded-full border bg-card px-3 py-1 text-sm" data-testid="emb-balance">
            {d}: <b className="tabular-nums">{n}</b> in stock
          </span>
        ))}
        <Button className="ml-auto" variant="gold" onClick={() => setOpen(true)}>
          <Plus /> Pieces received
        </Button>
      </div>
      <div className="overflow-x-auto rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Date</TableHead>
              <TableHead>Logo / design</TableHead>
              <TableHead>Supplier</TableHead>
              <TableHead className="text-right">Received</TableHead>
              <TableHead className="text-right">Rate</TableHead>
              <TableHead className="text-right">Used</TableHead>
              <TableHead className="text-right">Balance</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => (
              <TableRow key={r.id}>
                <TableCell>{fmtDate(r.date)}</TableCell>
                <TableCell className="font-medium">
                  {r.designCode}
                  {r.remarks && <div className="text-xs font-normal text-muted-foreground">{r.remarks}</div>}
                </TableCell>
                <TableCell className="text-sm">{r.supplier}</TableCell>
                <TableCell className="text-right tabular-nums">{r.qtyReceived}</TableCell>
                <TableCell className="text-right tabular-nums">{r.rate ? rupees(r.rate) : "—"}</TableCell>
                <TableCell className="text-right tabular-nums">{r.qtyUsed}</TableCell>
                <TableCell className="text-right font-semibold tabular-nums">{r.balance}</TableCell>
                <TableCell className="text-right">
                  {isPartner && r.qtyUsed === 0 && (
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Delete"
                      onClick={() =>
                        confirm("Delete this entry?") &&
                        start(async () => {
                          const res = await deleteEmbroideryBatch(r.id);
                          if (!res.ok) return void toast.error(res.error);
                          router.refresh();
                        })
                      }
                    >
                      <Trash2 className="text-muted-foreground" />
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell colSpan={3}>Total</TableCell>
              <TableCell className="text-right tabular-nums">{rows.reduce((s, r) => s + r.qtyReceived, 0)}</TableCell>
              <TableCell />
              <TableCell className="text-right tabular-nums">{rows.reduce((s, r) => s + r.qtyUsed, 0)}</TableCell>
              <TableCell className="text-right tabular-nums">{rows.reduce((s, r) => s + r.balance, 0)}</TableCell>
              <TableCell />
            </TableRow>
          </TableFooter>
        </Table>
      </div>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Embroidered pieces received</DialogTitle>
          </DialogHeader>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Date">
              <Input type="date" value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} />
            </Field>
            <Field label="Logo / design code">
              <Input value={v.designCode} onChange={(e) => setV({ ...v, designCode: e.target.value })} />
            </Field>
            <Field label="Pieces received">
              <Input type="number" min={1} value={v.qtyReceived} onChange={(e) => setV({ ...v, qtyReceived: Number(e.target.value) })} />
            </Field>
            <Field label="Rate per piece (₹)">
              <Input type="number" min={0} value={v.rate} onChange={(e) => setV({ ...v, rate: Number(e.target.value) })} />
            </Field>
            <Field label="Supplier" className="sm:col-span-2">
              <Input value={v.supplier} onChange={(e) => setV({ ...v, supplier: e.target.value })} />
            </Field>
            <Field label="Remarks" className="sm:col-span-2">
              <Input value={v.remarks} onChange={(e) => setV({ ...v, remarks: e.target.value })} />
            </Field>
          </div>
          <DialogFooter>
            <Button
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const r = await addEmbroideryBatch({ ...v, remarks: v.remarks || null });
                  if (!r.ok) return void toast.error(r.error);
                  setOpen(false);
                  router.refresh();
                })
              }
            >
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

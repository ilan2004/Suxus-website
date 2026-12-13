"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Plus, Save, Trash2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Field } from "@/components/app/field";
import { StatCard } from "@/components/app/stat-card";
import { addThreadEntry, deleteThreadEntry, type ThreadEntryInput } from "@/lib/actions/thread";
import { updateSetting } from "@/lib/actions/settings";
import type { ThreadStock } from "@/lib/thread";
import { fmtDate, num, rupees, today } from "@/lib/utils";

const KIND: Record<string, string> = { opening: "Opening count", purchase: "Bought", adjust: "Correction" };

export function ThreadView({ stock, items, canDelete, canSettings }: { stock: ThreadStock; items: string[]; canDelete: boolean; canSettings: boolean }) {
  const router = useRouter();
  const [entry, setEntry] = React.useState<ThreadEntryInput | null>(null);
  const [busy, start] = React.useTransition();
  const [per, setPer] = React.useState<Record<string, string>>(() =>
    Object.fromEntries(items.map((i) => [i, stock.settings.perPiece[i] != null ? String(stock.settings.perPiece[i]) : ""])),
  );
  const [other, setOther] = React.useState(String(stock.settings.other));
  const [low, setLow] = React.useState(String(stock.settings.lowCones));
  const first = stock.entries.length === 0;

  const saveEntry = () =>
    entry &&
    start(async () => {
      const r = await addThreadEntry(entry);
      if (!r.ok) return void toast.error(r.error);
      toast.success("Saved");
      setEntry(null);
      router.refresh();
    });
  const saveSettings = () =>
    start(async () => {
      const perPiece: Record<string, number> = {};
      for (const [k, v] of Object.entries(per)) if (v.trim() !== "") perPiece[k] = Number(v);
      const r = await updateSetting("thread", { perPiece, other: Number(other) || 0, lowCones: Number(low) || 0 });
      if (!r.ok) return void toast.error(r.error);
      toast.success("Cones per piece saved");
      router.refresh();
    });

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="In stock" ml="ബാക്കി" value={`${num(stock.balance)} cones`} tone={stock.low ? "warning" : undefined} />
        <StatCard label="Received" ml="വന്നത്" value={`${num(stock.into)} cones`} sub={stock.start ? `since ${fmtDate(stock.start)}` : undefined} />
        <StatCard label="Used" ml="ഉപയോഗിച്ചത്" value={`${num(stock.usedCones)} cones`} sub={`${stock.used.reduce((s, u) => s + u.pieces, 0)} pieces sewn`} />
        <div className="flex items-center justify-center rounded-xl border bg-card p-4">
          <Button onClick={() => setEntry({ date: today(), kind: first ? "opening" : "purchase", cones: 0 })}>
            <Plus /> {first ? "Enter opening count" : "Add cones"}
          </Button>
        </div>
      </div>

      {first && (
        <p className="rounded-lg border bg-muted/40 p-3 text-sm">
          Count the cones in the shop and enter them as the opening count. From that date on, every garment sewn takes its cones off (stitching orders and bulk
          orders at Stitching / Ready / Delivered, corporate staff at Stitched or later).
        </p>
      )}
      {stock.low && (
        <p className="flex items-center gap-2 rounded-lg border border-warning bg-warning/10 p-3 text-sm" data-testid="thread-low">
          <TriangleAlert className="size-4 text-warning" /> Thread is low — {num(stock.balance)} cones left (warning at {num(stock.settings.lowCones)}).
        </p>
      )}
      {stock.unset.length > 0 && (
        <p className="flex items-center gap-2 rounded-lg border border-warning bg-warning/10 p-3 text-sm" data-testid="thread-unset">
          <TriangleAlert className="size-4 shrink-0 text-warning" /> No cones per piece set for {stock.unset.join(", ")} — nothing is taken off for these until
          you set it below.
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="rounded-xl border bg-card">
          <p className="border-b px-4 py-3 text-sm font-medium">Received and corrections · വന്നത്</p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Entry</TableHead>
                <TableHead className="text-right">Cones</TableHead>
                <TableHead>Supplier / reason</TableHead>
                <TableHead className="w-8" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {stock.entries.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">
                    No entries yet.
                  </TableCell>
                </TableRow>
              )}
              {stock.entries.map((e) => (
                <TableRow key={e.id}>
                  <TableCell>{fmtDate(e.date)}</TableCell>
                  <TableCell>
                    {KIND[e.kind] ?? e.kind}
                    {e.rate != null && <span className="block text-xs text-muted-foreground">{rupees(e.rate, true)} / cone</span>}
                  </TableCell>
                  <TableCell className={`text-right tabular-nums ${e.cones < 0 ? "text-destructive" : ""}`}>
                    {e.cones > 0 && e.kind === "adjust" ? "+" : ""}
                    {num(e.cones)}
                  </TableCell>
                  <TableCell className="max-w-48 text-xs">
                    {[e.supplier, e.remarks].filter(Boolean).join(" · ")}
                    {e.createdBy && <span className="block text-muted-foreground">by {e.createdBy}</span>}
                  </TableCell>
                  <TableCell>
                    {canDelete && (
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Delete entry"
                        onClick={() =>
                          confirm("Delete this entry?") &&
                          start(async () => {
                            const r = await deleteThreadEntry(e.id);
                            if (!r.ok) return void toast.error(r.error);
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
          </Table>
        </div>

        <div className="rounded-xl border bg-card">
          <p className="border-b px-4 py-3 text-sm font-medium">Used · ഉപയോഗിച്ചത്</p>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Garment</TableHead>
                <TableHead>From</TableHead>
                <TableHead className="text-right">Pieces</TableHead>
                <TableHead className="text-right">Cones / piece</TableHead>
                <TableHead className="text-right">Cones</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {stock.used.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-6 text-center text-muted-foreground">
                    {stock.start ? "Nothing sewn since the opening count yet." : "Starts with the opening count."}
                  </TableCell>
                </TableRow>
              )}
              {stock.used.map((u) => (
                <TableRow key={`${u.source}|${u.item}`}>
                  <TableCell>{u.item}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{u.source}</TableCell>
                  <TableCell className="text-right tabular-nums">{u.pieces}</TableCell>
                  <TableCell className="text-right tabular-nums">{u.perPiece ? num(u.perPiece) : "—"}</TableCell>
                  <TableCell className="text-right tabular-nums">{num(u.cones)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
            {stock.used.length > 0 && (
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={4}>Total used</TableCell>
                  <TableCell className="text-right tabular-nums">{num(stock.usedCones)}</TableCell>
                </TableRow>
              </TableFooter>
            )}
          </Table>
        </div>
      </div>

      <div className="max-w-3xl rounded-xl border bg-card">
        <div className="border-b px-4 py-3">
          <p className="text-sm font-medium">Cones per piece · ഒരു പീസിന് എത്ര കോൺ</p>
          <p className="text-xs text-muted-foreground">
            How much of a cone one piece takes (e.g. 0.05 = one cone sews 20 pieces). Empty = the &quot;any other garment&quot; figure.
          </p>
        </div>
        <div className="grid gap-3 p-4 sm:grid-cols-3">
          {items.map((i) => (
            <Field key={i} label={i}>
              <Input
                type="number"
                min={0}
                step="0.01"
                inputMode="decimal"
                aria-label={`Cones per piece: ${i}`}
                value={per[i] ?? ""}
                placeholder={other}
                disabled={!canSettings}
                onChange={(e) => setPer({ ...per, [i]: e.target.value })}
              />
            </Field>
          ))}
          <Field label="Any other garment">
            <Input type="number" min={0} step="0.01" inputMode="decimal" value={other} disabled={!canSettings} onChange={(e) => setOther(e.target.value)} />
          </Field>
          <Field label="Warn when cones are at or below">
            <Input type="number" min={0} step="1" value={low} disabled={!canSettings} onChange={(e) => setLow(e.target.value)} />
          </Field>
        </div>
        {canSettings && (
          <div className="flex justify-end border-t px-4 py-3">
            <Button onClick={saveSettings} disabled={busy}>
              <Save /> Save
            </Button>
          </div>
        )}
      </div>

      <Dialog open={!!entry} onOpenChange={(o) => !o && setEntry(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{entry?.kind === "opening" ? "Opening count" : entry?.kind === "adjust" ? "Correction" : "Cones bought"}</DialogTitle>
          </DialogHeader>
          {entry && (
            <div className="grid gap-3">
              <div className="flex gap-2">
                {(["opening", "purchase", "adjust"] as const).map((k) => (
                  <Button key={k} type="button" size="sm" variant={entry.kind === k ? "default" : "outline"} onClick={() => setEntry({ ...entry, kind: k })}>
                    {KIND[k]}
                  </Button>
                ))}
              </div>
              <Field label="Date">
                <Input type="date" value={entry.date} onChange={(e) => setEntry({ ...entry, date: e.target.value })} />
              </Field>
              <Field label={entry.kind === "adjust" ? "Cones (+ found / − missing)" : "Cones"}>
                <Input
                  type="number"
                  step="0.5"
                  autoFocus
                  value={entry.cones ? String(entry.cones) : ""}
                  onChange={(e) => setEntry({ ...entry, cones: Number(e.target.value) })}
                />
              </Field>
              {entry.kind === "purchase" && (
                <>
                  <Field label="Rate per cone (₹)">
                    <Input
                      type="number"
                      min={0}
                      value={entry.rate ?? ""}
                      onChange={(e) => setEntry({ ...entry, rate: e.target.value === "" ? null : Number(e.target.value) })}
                    />
                  </Field>
                  <Field label="Supplier">
                    <Input value={entry.supplier ?? ""} onChange={(e) => setEntry({ ...entry, supplier: e.target.value })} />
                  </Field>
                </>
              )}
              <Field label={entry.kind === "adjust" ? "Reason (required)" : "Remarks"}>
                <Input value={entry.remarks ?? ""} onChange={(e) => setEntry({ ...entry, remarks: e.target.value })} />
              </Field>
            </div>
          )}
          <DialogFooter>
            <Button onClick={saveEntry} disabled={busy}>
              Save
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

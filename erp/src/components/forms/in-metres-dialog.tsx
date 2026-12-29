"use client";

import * as React from "react";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/app/field";
import { countInMetres } from "@/lib/actions/fabric-stock";
import { num, round2, rupees } from "@/lib/utils";

type F = { id: number; code: string; purchaseMtr: number; costPerMtr: number; pieceMtr?: number | null };

/** A piece that will be cut: its stock turns from pieces into metres (the value stays the same). */
export function InMetresDialog({ fabric: f, showCost, onClose, onSaved }: { fabric: F; showCost: boolean; onClose: () => void; onSaved: () => void }) {
  const [len, setLen] = React.useState(f.pieceMtr ? String(f.pieceMtr) : "");
  const [rate, setRate] = React.useState("");
  const [pending, start] = React.useTransition();
  const each = round2(Number(len) || 0);
  const valid = each > 0 && Number(rate) > 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const r = await countInMetres({ fabricId: f.id, metres: Number(len), saleRate: Number(rate) });
      if (!r.ok) return void toast.error(r.error);
      toast.success(`${r.data.code} is now ${num(r.data.metres)} m`);
      onClose();
      onSaved();
    });
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Sell by the metre <span className="ml">മീറ്ററിൽ വിൽക്കുക</span>
          </DialogTitle>
          <DialogDescription>{f.code} · the supplier&apos;s bill stays as it is. This cannot be turned back after the first sale.</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="grid gap-4">
          <div className="grid grid-cols-2 gap-4">
            <Field label="Length of one piece (m)" ml="ഒരു പീസിന്റെ നീളം" required htmlFor="im-len">
              <Input id="im-len" type="number" inputMode="decimal" min={0} step="0.01" value={len} onChange={(e) => setLen(e.target.value)} autoFocus required />
            </Field>
            <Field label="Sale rate / metre" ml="മീറ്റർ വില" required htmlFor="im-rate">
              <Input id="im-rate" type="number" inputMode="decimal" min={0} step="0.01" value={rate} onChange={(e) => setRate(e.target.value)} required />
            </Field>
          </div>
          {each > 0 && (
            <p className="rounded-md bg-muted/50 px-3 py-2 text-sm" data-testid="in-metres-result">
              {num(f.purchaseMtr)} pc → <b>{num(round2(f.purchaseMtr * each))} m</b>
              {showCost && <> · cost {rupees(round2(f.costPerMtr / each), true)} / m</>}
              {Number(rate) > 0 && <> · 1.20 m = {rupees(round2(1.2 * Number(rate)), true)}</>}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !valid}>
              {pending && <Loader2 className="animate-spin" />} Change to metres
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

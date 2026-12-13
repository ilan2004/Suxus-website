"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Field } from "@/components/app/field";
import { SearchSelect } from "@/components/app/search-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { saveCorporateOrder, type CorporateOrderInput } from "@/lib/actions/corporate";
import { round2, today } from "@/lib/utils";

export type FabricOpt = { id: number; code: string; brand: string; shade: string | null; active: boolean; balance: number };

export function CorporateForm({
  initial,
  fabrics,
  staffCount = 0,
  designs,
}: {
  initial?: CorporateOrderInput;
  fabrics: FabricOpt[];
  staffCount?: number;
  designs: string[];
}) {
  const router = useRouter();
  const [v, setV] = React.useState<CorporateOrderInput>(
    initial ?? { date: today(), companyName: "", item: "Shirt", rate: 0, metresPerPiece: 0, fabricId: null, embroideryCode: null, logoRate: 40, discountType: "amount", discountValue: 0 },
  );
  const [pending, start] = React.useTransition();
  const set = (p: Partial<CorporateOrderInput>) => setV((o) => ({ ...o, ...p }));
  const fabric = fabrics.find((f) => f.id === v.fabricId);
  const [expected, setExpected] = React.useState<number>(Math.max(staffCount, 1));
  const needed = round2(Number(v.metresPerPiece || 0) * expected);
  const short = fabric && needed > fabric.balance;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    start(async () => {
      const r = await saveCorporateOrder(v);
      if (!r.ok) return void toast.error(r.error);
      toast.success(`${r.data.orderNo} saved`);
      router.push(`/corporate/${r.data.id}`);
      router.refresh();
    });
  };

  return (
    <form onSubmit={submit} className="grid gap-5">
      <section className="grid gap-4 rounded-xl border bg-card p-5 sm:grid-cols-2">
        <h2 className="font-display text-lg font-semibold sm:col-span-2">Company · ബിൽ ആർക്ക്</h2>
        <Field label="Company name" ml="കമ്പനി" required>
          <Input value={v.companyName} onChange={(e) => set({ companyName: e.target.value })} placeholder="PRO TRANS LOGISTIC LLP" />
        </Field>
        <Field label="Client / Brand" ml="ആർക്ക് വേണ്ടി" hint="Who the company works for, e.g. Nesto">
          <Input value={v.clientBrand ?? ""} onChange={(e) => set({ clientBrand: e.target.value })} />
        </Field>
        <Field label="Contact person">
          <Input value={v.contactPerson ?? ""} onChange={(e) => set({ contactPerson: e.target.value })} />
        </Field>
        <Field label="Contact phone">
          <Input value={v.contactPhone ?? ""} onChange={(e) => set({ contactPhone: e.target.value })} inputMode="tel" />
        </Field>
        <Field label="Billing address" ml="ബില്ലിലെ വിലാസം" className="sm:col-span-2">
          <Textarea rows={2} value={v.billingAddress ?? ""} onChange={(e) => set({ billingAddress: e.target.value })} />
        </Field>
        <Field label="GSTIN">
          <Input value={v.gstin ?? ""} onChange={(e) => set({ gstin: e.target.value.toUpperCase() })} />
        </Field>
        <Field label="Order date" required>
          <Input type="date" value={v.date} onChange={(e) => set({ date: e.target.value })} />
        </Field>
      </section>

      <section className="grid gap-4 rounded-xl border bg-card p-5 sm:grid-cols-2">
        <h2 className="font-display text-lg font-semibold sm:col-span-2">Uniform · യൂണിഫോം</h2>
        <Field label="Item" ml="ഐറ്റം" required>
          <Input value={v.item} onChange={(e) => set({ item: e.target.value })} placeholder="Driver uniform" />
        </Field>
        <Field label="Rate per piece (₹)" ml="ഒരു പീസിന്" hint="One rate for the whole order — the company bill is pieces × rate" required>
          <Input type="number" min={0} step="1" value={v.rate ?? 0} onChange={(e) => set({ rate: Number(e.target.value) })} />
        </Field>
        <Field label="Embroidered logo charge (₹ per piece)" ml="ലോഗോ ചാർജ്" hint="Added to the company bill for every piece when the order has an embroidered logo">
          <Input type="number" min={0} step="1" value={v.logoRate ?? 40} onChange={(e) => set({ logoRate: Number(e.target.value) })} />
        </Field>
        <Field label="Discount on the company bill" ml="ഡിസ്കൗണ്ട്" hint={v.discountType === "percent" ? "% of the bill before discount" : "₹ off the bill"}>
          <div className="flex gap-2">
            <Input type="number" min={0} step="1" value={v.discountValue ?? 0} onChange={(e) => set({ discountValue: Number(e.target.value) })} aria-label="Discount" />
            <select
              aria-label="Discount in"
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={v.discountType ?? "amount"}
              onChange={(e) => set({ discountType: e.target.value as "amount" | "percent" })}
            >
              <option value="amount">₹</option>
              <option value="percent">%</option>
            </select>
          </div>
        </Field>
        <Field label="Fabric (from Fabric Stock)" ml="തുണി" className="sm:col-span-2">
          <SearchSelect
            allowClear
            value={v.fabricId ? String(v.fabricId) : null}
            onChange={(x) => set({ fabricId: x ? Number(x) : null })}
            placeholder="Choose the fabric code…"
            options={fabrics
              .filter((f) => f.active || f.id === v.fabricId)
              .map((f) => ({
                value: String(f.id),
                label: `${f.code} — ${f.brand}${f.shade ? ` · ${f.shade}` : ""}`,
                sub: `${f.balance} m in stock`,
                keywords: [f.code],
              }))}
          />
        </Field>
        <Field label="Metres per piece" ml="ഒരു പീസിന് മീറ്റർ">
          <Input type="number" min={0} step="0.05" value={v.metresPerPiece ?? 0} onChange={(e) => set({ metresPerPiece: Number(e.target.value) })} />
        </Field>
        <Field label="Expected staff (for the fabric check)" hint="Total metres = metres per piece × pieces">
          <Input type="number" min={1} value={expected} onChange={(e) => setExpected(Math.max(1, Number(e.target.value) || 1))} />
        </Field>
        {fabric && (
          <div
            className={`sm:col-span-2 flex items-start gap-2 rounded-lg border p-3 text-sm ${short ? "border-warning bg-warning/10" : "bg-muted/40"}`}
            data-testid="fabric-check"
          >
            {short && <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" />}
            <span>
              Total metres {needed} m · {fabric.code} has {fabric.balance} m in stock
              {short ? ` — ${round2(needed - fabric.balance)} m short. Add stock before cutting.` : "."}
            </span>
          </div>
        )}
        <Field label="Logo / design code (embroidered pocket)" hint="Leave empty if this uniform has no logo">
          <Input list="emb-designs" value={v.embroideryCode ?? ""} onChange={(e) => set({ embroideryCode: e.target.value })} />
          <datalist id="emb-designs">
            {designs.map((d) => (
              <option key={d} value={d} />
            ))}
          </datalist>
        </Field>
        <Field label="Delivery date">
          <Input type="date" value={v.deliveryDate ?? ""} onChange={(e) => set({ deliveryDate: e.target.value })} />
        </Field>
        <Field label="Remarks" className="sm:col-span-2">
          <Textarea rows={2} value={v.remarks ?? ""} onChange={(e) => set({ remarks: e.target.value })} />
        </Field>
      </section>

      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" onClick={() => router.back()}>
          Cancel
        </Button>
        <Button type="submit" size="lg" disabled={pending}>
          {pending && <Loader2 className="animate-spin" />} Save order
        </Button>
      </div>
    </form>
  );
}

"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, ListChecks } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { applyPriceList } from "@/lib/actions/fabrics";
import { guessCategory, matchScore, parseList } from "@/lib/price-list";
import { cn, rupees } from "@/lib/utils";

type Item = {
  id: number;
  code: string;
  brand: string;
  type: string | null;
  shade: string | null;
  unit: string | null;
  supplierId: number | null;
  composition: string | null;
  saleRate: number;
  familyPrice: number | null;
  balance: number;
};
type Row = { key: string; name: string; qty: number | null; price: string; fabricId: number | null; category: string; on: boolean; score: number };

const label = (i: Item) => [i.code, i.brand, i.type, i.shade].filter(Boolean).join(" · ");

export function PriceListView({ items, categories, suppliers }: { items: Item[]; categories: string[]; suppliers: { id: number; name: string }[] }) {
  const router = useRouter();
  const [text, setText] = useState("");
  const [supplierId, setSupplierId] = useState<string>(() => String(suppliers.find((s) => /kesari/i.test(s.name))?.id ?? ""));
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, start] = useTransition();

  const pool = useMemo(() => (supplierId ? items.filter((i) => String(i.supplierId) === supplierId) : items), [items, supplierId]);
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);

  const read = () => {
    const lines = parseList(text);
    if (!lines.length) return void toast.error("No lines with a price found — one item per line, the price at the end");
    const has = new Set(categories);
    setRows(
      lines.map((l) => {
        const ranked = pool.map((i) => ({ i, s: matchScore(l.name, `${i.brand} ${i.type ?? ""} ${i.shade ?? ""} ${i.code}`) })).sort((a, b) => b.s - a.s);
        const best = ranked[0] && ranked[0].s > 0 ? ranked[0] : null;
        // a clear winner only: a tie with the next one is left for you to choose
        const sure = best && (!ranked[1] || ranked[1].s < best.s);
        const cat = guessCategory(l.name);
        return {
          key: `${l.line}`,
          name: l.name,
          qty: l.qty,
          price: String(l.price),
          fabricId: sure ? best!.i.id : null,
          category: cat && has.has(cat) ? cat : "",
          on: !!sure,
          score: best?.s ?? 0,
        };
      }),
    );
  };

  const set = (key: string, p: Partial<Row>) => setRows((rs) => rs && rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
  const chosen = (rows ?? []).filter((r) => r.on && r.fabricId && Number(r.price) > 0);
  const dupes = new Set(chosen.map((r) => r.fabricId).filter((id, i, a) => a.indexOf(id) !== i));

  const apply = () =>
    start(async () => {
      if (!window.confirm(`Set the family price on ${chosen.length} item(s)?`)) return;
      const r = await applyPriceList(chosen.map((x) => ({ fabricId: x.fabricId!, familyPrice: Number(x.price), composition: x.category || null })));
      if (!r.ok) return void toast.error(r.error);
      toast.success(`Family price set on ${r.data.changed} item(s)`);
      setRows(null);
      setText("");
      router.refresh();
    });

  return (
    <div className="space-y-4">
      <div className="grid gap-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Match against items of</span>
          <select value={supplierId} onChange={(e) => (setSupplierId(e.target.value), setRows(null))} className="h-9 rounded-md border bg-background px-2" aria-label="Supplier">
            <option value="">all suppliers</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <span className="text-xs text-muted-foreground">({pool.length} items)</span>
        </div>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          rows={8}
          placeholder={"Paste the list — one item per line, e.g.\n1 Men Kurta Panipuri 12 190 2,280\nMens Pant 584 – L 90"}
          aria-label="Price list"
          className="font-mono text-xs"
        />
        <div>
          <Button onClick={read} disabled={!text.trim()}>
            <ListChecks /> Read the list · ലിസ്റ്റ് വായിക്കുക
          </Button>
        </div>
      </div>

      {rows && (
        <div className="rounded-xl border bg-card">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="w-8 p-2" />
                  <th className="p-2">In the list</th>
                  <th className="p-2">Item</th>
                  <th className="p-2">Category</th>
                  <th className="p-2 text-right">Family price</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const it = r.fabricId ? byId.get(r.fabricId) : null;
                  const ranked = pool
                    .map((i) => ({ i, s: matchScore(r.name, `${i.brand} ${i.type ?? ""} ${i.shade ?? ""} ${i.code}`) }))
                    .sort((a, b) => b.s - a.s || a.i.code.localeCompare(b.i.code));
                  return (
                    <tr key={r.key} className={cn("border-t align-top", !r.on && "opacity-60")}>
                      <td className="p-2">
                        <input type="checkbox" checked={r.on} disabled={!r.fabricId} onChange={(e) => set(r.key, { on: e.target.checked })} aria-label={`Use ${r.name}`} />
                      </td>
                      <td className="p-2">
                        {r.name}
                        {r.qty != null && <span className="block text-xs text-muted-foreground">{r.qty} pcs in the list</span>}
                      </td>
                      <td className="p-2">
                        <select
                          value={r.fabricId ?? ""}
                          onChange={(e) => set(r.key, { fabricId: e.target.value ? Number(e.target.value) : null, on: !!e.target.value })}
                          className={cn("h-9 w-full max-w-80 rounded-md border bg-background px-2", !r.fabricId && "border-warning")}
                          aria-label={`Item for ${r.name}`}
                        >
                          <option value="">— choose the item —</option>
                          {ranked.map(({ i, s }) => (
                            <option key={i.id} value={i.id}>
                              {s > 0 ? "★ " : ""}
                              {label(i)}
                            </option>
                          ))}
                        </select>
                        {it && (
                          <span className="mt-0.5 block text-xs text-muted-foreground">
                            Sale rate {rupees(it.saleRate)} · {it.balance} {it.unit === "piece" ? "pcs" : "m"} in stock
                            {it.familyPrice ? ` · family now ${rupees(it.familyPrice)}` : ""}
                            {dupes.has(it.id) && <span className="text-warning"> · on another line too</span>}
                          </span>
                        )}
                        {!r.fabricId && <span className="mt-0.5 block text-xs text-warning">Not sure which item — choose it, or leave it unticked</span>}
                      </td>
                      <td className="p-2">
                        <select value={r.category} onChange={(e) => set(r.key, { category: e.target.value })} className="h-9 rounded-md border bg-background px-2" aria-label={`Category for ${r.name}`}>
                          <option value="">keep {it?.composition ? `(${it.composition})` : ""}</option>
                          {categories.map((c) => (
                            <option key={c}>{c}</option>
                          ))}
                        </select>
                      </td>
                      <td className="p-2 text-right">
                        <Input type="number" min={0} step="1" value={r.price} onChange={(e) => set(r.key, { price: e.target.value })} className="ml-auto h-9 w-24 text-right" aria-label={`Family price for ${r.name}`} />
                        {it && Number(r.price) > it.saleRate && it.saleRate > 0 && <span className="block text-xs text-warning">above the sale rate</span>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t p-3">
            <Button variant="gold" onClick={apply} disabled={busy || !chosen.length}>
              <Check /> Apply to {chosen.length} item(s)
            </Button>
            <span className="text-xs text-muted-foreground">
              {rows.length - chosen.length} line(s) left out. Family price can be changed later in each item (<Link href="/fabrics" className="underline">Fabric Stock</Link> → Edit).
            </span>
          </div>
        </div>
      )}
    </div>
  );
}

"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { deleteMoqRule, saveMoqRule } from "@/lib/actions/procurement";

type Rule = { id: number; supplierId: number; supplierName: string; scope: string; brandName: string | null; catalogueVersionId: number | null; catalogueName: string | null; catalogueBrand: string | null; quality: string | null; fabricCode: string | null; basis: string; minMetres: number | null; noMoqRequired: boolean; noMoqConfirmedBy: string | null; noMoqConfirmedVia: string | null; noMoqConfirmedOn: string | null; noMoqEvidence: string | null; note: string | null; active: boolean; updatedBy: string | null };
const SCOPES = [["supplier", "Whole supplier"], ["brand", "A brand"], ["catalogue", "A catalogue"], ["quality", "A quality"], ["code", "One shade (code)"]] as const;
const covers = (r: Rule) => [r.brandName && `Brand ${r.brandName}`, r.catalogueVersionId && `${r.catalogueBrand ?? ""} ${r.catalogueName ?? ""}`.trim(), r.quality && `Quality ${r.quality}`, r.fabricCode && `Shade ${r.fabricCode}`].filter(Boolean).join(" · ") || "Everything from this supplier";

export function RuleEditor({ isOwner, rules, suppliers, catalogues }: { isOwner: boolean; rules: Rule[]; suppliers: { id: number; name: string }[]; catalogues: { id: number; supplierId: number | null; label: string }[] }) {
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const blank = { id: undefined as number | undefined, supplierId: "", scope: "quality", brandName: "", catalogueVersionId: "", quality: "", fabricCode: "", basis: "per_quality", minMetres: "", note: "", active: true, noMoq: false, noMoqBy: "", noMoqVia: "WhatsApp", noMoqOn: "", noMoqEvidence: "" };
  const [f, setF] = React.useState(blank);
  const edit = (r: Rule) => setF({ id: r.id, supplierId: String(r.supplierId), scope: r.scope, brandName: r.brandName ?? "", catalogueVersionId: r.catalogueVersionId ? String(r.catalogueVersionId) : "", quality: r.quality ?? "", fabricCode: r.fabricCode ?? "", basis: r.basis, minMetres: r.minMetres == null ? "" : String(r.minMetres), note: r.note ?? "", active: r.active, noMoq: r.noMoqRequired, noMoqBy: r.noMoqConfirmedBy ?? "", noMoqVia: r.noMoqConfirmedVia ?? "WhatsApp", noMoqOn: r.noMoqConfirmedOn ?? "", noMoqEvidence: r.noMoqEvidence ?? "" });
  const save = (over?: Partial<typeof f>) =>
    start(async () => {
      const g = { ...f, ...over };
      const res = await saveMoqRule({ id: g.id, supplierId: Number(g.supplierId), scope: g.scope, brandName: g.brandName || null, catalogueVersionId: g.catalogueVersionId ? Number(g.catalogueVersionId) : null, quality: g.quality || null, fabricCode: g.fabricCode || null, basis: g.scope === "code" ? "per_shade" : (g.basis as "per_shade"), minMetres: g.noMoq ? null : Number(g.minMetres), noMoqRequired: g.noMoq, noMoqBy: g.noMoq ? g.noMoqBy : null, noMoqVia: g.noMoq ? (g.noMoqVia as "WhatsApp") : null, noMoqOn: g.noMoq ? g.noMoqOn || null : null, noMoqEvidence: g.noMoq ? g.noMoqEvidence : null, note: g.note || null, active: g.active });
      if (!res.ok) return void toast.error(res.error);
      toast.success("MOQ rule saved");
      setF(blank);
      router.refresh();
    });
  const del = (r: Rule) =>
    start(async () => {
      if (!window.confirm(`Delete this rule? ${r.supplierName} fabrics it covered become "MOQ Not Set" and purchase orders are blocked until a rule is recorded again.`)) return;
      const res = await deleteMoqRule({ id: r.id });
      if (!res.ok) return void toast.error(res.error);
      toast.success("MOQ rule deleted");
      setF(blank);
      router.refresh();
    });
  const cat = catalogues.filter((c) => !f.supplierId || c.supplierId === Number(f.supplierId));
  return (
    <div className="grid gap-3">
      <section className="overflow-x-auto rounded-xl border bg-card">
        <table className="w-full text-sm" data-testid="moq-rules">
          <thead className="text-left text-xs text-muted-foreground"><tr><th className="p-2">Supplier</th><th className="p-2">Covers</th><th className="p-2">Counted</th><th className="p-2 text-right">Minimum</th><th className="p-2">Note</th><th className="p-2" /></tr></thead>
          <tbody>
            {rules.length === 0 && <tr><td className="p-3 text-muted-foreground" colSpan={6}>No MOQ rule yet — every fabric shows &quot;MOQ Not Set&quot;.</td></tr>}
            {rules.map((r) => (
              <tr key={r.id} className={`border-t ${r.active ? "" : "opacity-50"}`} data-testid="moq-rule-row">
                <td className="p-2">{r.supplierName}</td>
                <td className="p-2">{covers(r)}</td>
                <td className="p-2">{r.basis === "per_shade" ? "per shade" : "per quality"}</td>
                <td className="p-2 text-right font-medium" data-testid="moq-min-cell">{r.noMoqRequired ? <span title={`${r.noMoqConfirmedBy ?? ""} via ${r.noMoqConfirmedVia ?? ""} on ${r.noMoqConfirmedOn ?? ""}: ${r.noMoqEvidence ?? ""}`}>No MOQ required</span> : `${r.minMetres} m`}</td>
                <td className="p-2 text-xs text-muted-foreground">{r.note}{r.active ? "" : " (inactive)"}</td>
                <td className="p-2 text-right">{isOwner && <span className="flex justify-end gap-1"><Button variant="outline" size="sm" onClick={() => edit(r)} data-testid={`edit-rule-${r.id}`}>Edit</Button><Button variant="outline" size="sm" onClick={() => del(r)} data-testid={`delete-rule-${r.id}`}>Delete</Button></span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {isOwner ? (
        <section className="grid gap-2 rounded-xl border bg-card p-4 text-sm" data-testid="moq-form">
          <h2 className="font-semibold">{f.id ? `Change rule #${f.id}` : "Add a rule"} <span className="ml">മിനിമം ഓർഡർ ചേർക്കുക</span></h2>
          <div className="grid gap-2 sm:grid-cols-3">
            <select value={f.supplierId} onChange={(e) => setF({ ...f, supplierId: e.target.value, catalogueVersionId: "" })} className="h-10 rounded-md border bg-background px-2" data-testid="moq-supplier"><option value="">Supplier…</option>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
            <select value={f.scope} onChange={(e) => setF({ ...f, scope: e.target.value, basis: e.target.value === "code" ? "per_shade" : f.basis })} className="h-10 rounded-md border bg-background px-2" data-testid="moq-scope">{SCOPES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            <select value={f.basis} disabled={f.scope === "code"} onChange={(e) => setF({ ...f, basis: e.target.value })} className="h-10 rounded-md border bg-background px-2" data-testid="moq-basis"><option value="per_quality">Counted per quality (all shades together)</option><option value="per_shade">Counted per shade (each code alone)</option></select>
            {f.scope === "brand" && <input placeholder="Brand (e.g. Qmax World)" value={f.brandName} onChange={(e) => setF({ ...f, brandName: e.target.value })} className="h-10 rounded-md border bg-background px-2" data-testid="moq-brand" />}
            {["catalogue", "quality", "code"].includes(f.scope) && <select value={f.catalogueVersionId} onChange={(e) => setF({ ...f, catalogueVersionId: e.target.value })} className="h-10 rounded-md border bg-background px-2" data-testid="moq-catalogue"><option value="">Catalogue…</option>{cat.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</select>}
            {["quality", "code"].includes(f.scope) && <input placeholder="Quality (as in the catalogue)" value={f.quality} onChange={(e) => setF({ ...f, quality: e.target.value })} className="h-10 rounded-md border bg-background px-2" data-testid="moq-quality" />}
            {f.scope === "code" && <input placeholder="Shade / fabric code" value={f.fabricCode} onChange={(e) => setF({ ...f, fabricCode: e.target.value })} className="h-10 rounded-md border bg-background px-2" data-testid="moq-code" />}
            <input inputMode="decimal" placeholder="Minimum metres" disabled={f.noMoq} value={f.minMetres} onChange={(e) => setF({ ...f, minMetres: e.target.value })} className="h-10 rounded-md border bg-background px-2" data-testid="moq-min" />
            <input placeholder="Note (where the supplier said it)" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} className="h-10 rounded-md border bg-background px-2 sm:col-span-2" />
          </div>
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.noMoq} onChange={(e) => setF({ ...f, noMoq: e.target.checked, minMetres: e.target.checked ? "" : f.minMetres })} data-testid="moq-none" /> The supplier confirmed there is NO minimum (owner records the supplier&apos;s confirmation)</label>
          {f.noMoq && (
            <div className="grid gap-2 rounded-md border border-dashed p-2 sm:grid-cols-3" data-testid="moq-none-box">
              <input placeholder="Who at the supplier confirmed" value={f.noMoqBy} onChange={(e) => setF({ ...f, noMoqBy: e.target.value })} className="h-10 rounded-md border bg-background px-2" data-testid="moq-none-by" />
              <select value={f.noMoqVia} onChange={(e) => setF({ ...f, noMoqVia: e.target.value })} className="h-10 rounded-md border bg-background px-2" data-testid="moq-none-via">{["WhatsApp", "Phone", "Email", "Visit"].map((v) => <option key={v}>{v}</option>)}</select>
              <input type="date" value={f.noMoqOn} onChange={(e) => setF({ ...f, noMoqOn: e.target.value })} className="h-10 rounded-md border bg-background px-2" data-testid="moq-none-on" />
              <input placeholder="Evidence — the supplier's words / message reference (min 10 characters)" value={f.noMoqEvidence} onChange={(e) => setF({ ...f, noMoqEvidence: e.target.value })} className="h-10 rounded-md border bg-background px-2 sm:col-span-3" data-testid="moq-none-evidence" />
            </div>
          )}
          <label className="flex items-center gap-2"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Active</label>
          <div className="flex gap-2"><Button disabled={pending || !f.supplierId || (f.noMoq ? !(f.noMoqBy && f.noMoqOn && f.noMoqEvidence.length >= 10) : !(Number(f.minMetres) > 0))} onClick={() => save()} data-testid="moq-save">{f.id ? "Save change" : "Add rule"}</Button>{f.id && <Button variant="outline" onClick={() => setF(blank)}>Cancel</Button>}</div>
        </section>
      ) : <p className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">You can see the MOQ rules but only the owner can add, change or delete them. Notes and the supplier&apos;s evidence on a rule are visible to the owner and partners only.</p>}
    </div>
  );
}

"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Check, Loader2, Pencil, Plus, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Field } from "@/components/app/field";
import { ListSelect } from "@/components/app/search-select";
import { approveDraft, discardDraft, editDraft, settleStuckDraft } from "@/lib/actions/entry-drafts";
import { KIND_LABEL, type DraftKind, type DraftLists } from "@/lib/entry-drafts";
import { fmtDate, rupees } from "@/lib/utils";

type Data = Record<string, unknown>;
export type DraftItem = { id: number; kind: DraftKind; data: Data; status: string; error: string | null; title: string; amount: number | null; app: string; createdAt: string; updatedAt: string; href: string | null; decidedBy: string | null; warnings: string[] };

type F = { key: string; en: string; ml?: string; as?: "date" | "number" | "long" | "category" | "partner" | "mode" | "supplier"; required?: boolean };
const DATE: F = { key: "date", en: "Date", ml: "തീയതി", as: "date", required: true };
const PAID_BY: F = { key: "paidBy", en: "Paid by", ml: "ആര് കൊടുത്തു", as: "partner", required: true };
const MODE: F = { key: "mode", en: "Mode", ml: "രീതി", as: "mode", required: true };
const AMOUNT: F = { key: "amount", en: "Amount", ml: "തുക", as: "number", required: true };
const SUPPLIER: F = { key: "supplier", en: "Supplier", ml: "സപ്ലയർ", as: "supplier", required: true };
const BILL: F = { key: "invoiceNo", en: "Bill no.", ml: "ബിൽ നം." };
const REMARKS: F = { key: "remarks", en: "Remarks", ml: "കുറിപ്പ്", as: "long" };
const FIELDS: Record<DraftKind, F[]> = {
  supplier: [
    { key: "name", en: "Name", ml: "പേര്", required: true }, { key: "type", en: "Type" }, { key: "place", en: "Place", ml: "സ്ഥലം" }, { key: "phone", en: "Phone", ml: "ഫോൺ" }, { key: "gstNo", en: "GSTIN" },
    { key: "upi", en: "UPI" }, { key: "bank", en: "Bank" }, { key: "supplies", en: "Supplies", ml: "എന്ത് തരുന്നു" }, { key: "notes", en: "Notes", ml: "കുറിപ്പ്", as: "long" },
  ],
  setup_expense: [DATE, AMOUNT, { key: "category", en: "Category", ml: "വിഭാഗം", as: "category", required: true }, { key: "description", en: "Description", ml: "വിവരണം", as: "long", required: true }, { key: "paidTo", en: "Paid to", ml: "ആർക്ക്" }, PAID_BY, MODE, { key: "billNo", en: "Bill no.", ml: "ബിൽ നം." }, REMARKS],
  purchase: [SUPPLIER, DATE, BILL, { key: "description", en: "Description", ml: "വിവരണം", as: "long", required: true }, { key: "qty", en: "Quantity", ml: "എണ്ണം", as: "number", required: true }, { key: "rate", en: "Rate (before GST)", ml: "വില", as: "number", required: true }, { key: "gstPct", en: "GST %", as: "number" }, REMARKS],
  fabric_bill: [SUPPLIER, DATE, BILL, { key: "discount", en: "Discount", ml: "കിഴിവ്", as: "number" }, { key: "freight", en: "Freight", ml: "ചരക്കുകൂലി", as: "number" }, { key: "gst", en: "GST ₹", as: "number" }, { key: "roundOff", en: "Round off", as: "number" }, { key: "total", en: "Bill total", ml: "ബിൽ തുക", as: "number", required: true }],
  supplier_payment: [SUPPLIER, DATE, AMOUNT, PAID_BY, MODE, { key: "ref", en: "Reference", ml: "റഫറൻസ്" }, { key: "note", en: "Note", ml: "കുറിപ്പ്", as: "long" }],
};
const MONEY = new Set(["amount", "rate", "discount", "freight", "gst", "roundOff", "total"]);
type Line = { brand: string; shade?: string; composition: string; type?: string; unit: "metre" | "piece"; qty: number; rate: number; saleRate: number; remarks?: string };
const linesOf = (d: Data) => (Array.isArray(d.lines) ? (d.lines as Line[]) : []);
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", hour: "numeric", minute: "2-digit" });
const show = (f: F, v: unknown) => (f.as === "date" ? fmtDate(String(v)) : MONEY.has(f.key) ? rupees(Number(v)) : String(v));
const DONE: Record<string, string> = { approved: "Approved · അംഗീകരിച്ചു", discarded: "Deleted · ഒഴിവാക്കി", withdrawn: "Taken back by the app" };

export function DraftsView({ rows, decided, lists, suppliers }: { rows: DraftItem[]; decided: DraftItem[]; lists: DraftLists; suppliers: string[] }) {
  const [editing, setEditing] = React.useState<DraftItem | null>(null);
  return (
    <div className="grid max-w-3xl gap-4">
      {rows.length === 0 && <p className="rounded-xl border bg-card p-6 text-sm text-muted-foreground">Nothing is waiting. · അംഗീകരിക്കാൻ ഒന്നുമില്ല.</p>}
      {rows.map((r) => (
        <Card key={r.id} r={r} onEdit={() => setEditing(r)} />
      ))}
      {decided.length > 0 && (
        <section className="rounded-xl border bg-card p-5">
          <h2 className="mb-3 font-medium">Recently decided</h2>
          <ul className="grid gap-2 text-sm">
            {decided.map((r) => (
              <li key={r.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 border-t pt-2 first:border-0 first:pt-0">
                <span className="min-w-0 flex-1 truncate">{r.href ? <Link href={r.href} className="underline">{r.title}</Link> : r.title}</span>
                {r.amount != null && <span className="tabular-nums">{rupees(r.amount)}</span>}
                <span className="w-full text-xs text-muted-foreground">{KIND_LABEL[r.kind].en} · {DONE[r.status] ?? r.status}{r.decidedBy ? ` · ${r.decidedBy}` : ""} · {when(r.updatedAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {editing && <EditSheet key={editing.id} r={editing} lists={lists} suppliers={suppliers} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Card({ r, onEdit }: { r: DraftItem; onEdit: () => void }) {
  const router = useRouter();
  const [busy, start] = React.useTransition();
  const run = (fn: () => Promise<void>) => start(async () => { await fn().catch(() => void toast.error("No connection. Look at the list again before you retry")); router.refresh(); });
  const approve = () =>
    run(async () => {
      let res = await approveDraft(r.id);
      if (res.ok && "lookalikes" in res.data) {
        if (!confirm(`This may already be in the ERP:\n\n${res.data.lookalikes.join("\n")}\n\nSave it anyway? · എന്നാലും ചേർക്കണോ?`)) return;
        res = await approveDraft(r.id, true);
      }
      if (!res.ok) return void toast.error(res.error);
      toast.success("Saved · ചേർത്തു");
    });
  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, done: string) =>
    run(async () => {
      const res = await fn();
      if (res.ok) toast.success(done);
      else toast.error(res.error);
    });
  const lines = linesOf(r.data);
  return (
    <section className="rounded-xl border bg-card p-5" data-testid="draft" data-kind={r.kind}>
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <div className="min-w-0 flex-1">
          <Badge variant="secondary" className="h-auto max-w-full shrink whitespace-normal">{KIND_LABEL[r.kind].en} · {KIND_LABEL[r.kind].ml}</Badge>
          <h2 className="mt-2 font-medium break-words">{r.title}</h2>
        </div>
        {r.amount != null && <p className="text-lg font-semibold tabular-nums">{rupees(r.amount)}</p>}
      </div>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        {FIELDS[r.kind].filter((f) => r.data[f.key] !== undefined && r.data[f.key] !== "" && r.data[f.key] !== r.title && f.key !== "amount" && f.key !== "total").map((f) => (
          <React.Fragment key={f.key}>
            <dt className="text-muted-foreground">{f.en}</dt>
            <dd className="min-w-0 break-words whitespace-pre-wrap">{show(f, r.data[f.key])}</dd>
          </React.Fragment>
        ))}
      </dl>
      {lines.length > 0 && (
        <ul className="mt-3 grid gap-2 rounded-lg border p-3 text-sm">
          {lines.map((l, i) => (
            <li key={i} className="border-t pt-2 first:border-0 first:pt-0">
              <div className="flex gap-3"><span className="min-w-0 flex-1 font-medium">{[l.brand, l.shade].filter(Boolean).join(" · ")}</span><span className="tabular-nums">{rupees(l.qty * l.rate)}</span></div>
              <p className="text-xs text-muted-foreground">{l.composition}{l.type ? ` · ${l.type}` : ""} · {l.qty} {l.unit === "piece" ? "pcs" : "m"} × {rupees(l.rate)} · sells at {l.saleRate ? rupees(l.saleRate) : "no price yet"}{l.remarks ? ` · ${l.remarks}` : ""}</p>
            </li>
          ))}
        </ul>
      )}
      {(r.error || r.warnings.length > 0) && (
        <div className="mt-3 flex gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm" data-testid="draft-warning">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <ul className="grid min-w-0 gap-1">{r.error && <li>Not saved: {r.error}</li>}{r.warnings.map((w) => <li key={w}>{w}</li>)}</ul>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">{r.app} · {when(r.createdAt)}</p>
      {r.status === "approving" ? (
        <div className="mt-3 grid gap-2 rounded-lg border p-3 text-sm">
          <p>Saving was started and did not finish. Look in the ERP whether this entry is there, then choose.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={busy} onClick={() => act(() => settleStuckDraft(r.id, true), "Closed")}>It is there</Button>
            <Button variant="outline" size="sm" disabled={busy} onClick={() => act(() => settleStuckDraft(r.id, false), "Back to waiting")}>It is not there</Button>
          </div>
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2">
          <Button onClick={approve} disabled={busy} className="flex-1 sm:flex-none">{busy ? <Loader2 className="animate-spin" /> : <Check />} Approve · <span className="font-ml">അംഗീകരിക്കുക</span></Button>
          <Button variant="outline" onClick={onEdit} disabled={busy}><Pencil /> Edit</Button>
          <Button variant="ghost" className="text-destructive" disabled={busy} onClick={() => confirm("Delete this draft? · ഒഴിവാക്കണോ?") && act(() => discardDraft(r.id), "Deleted")}><Trash2 /> Delete</Button>
        </div>
      )}
    </section>
  );
}

const num = (s: string) => (s.trim() === "" ? undefined : Number(s));

function EditSheet({ r, lists, suppliers, onClose }: { r: DraftItem; lists: DraftLists; suppliers: string[]; onClose: () => void }) {
  const router = useRouter();
  const [v, setV] = React.useState<Data>(r.data);
  const [busy, start] = React.useTransition();
  const set = (k: string, x: unknown) => setV((s) => ({ ...s, [k]: x }));
  const lines = linesOf(v);
  const setLine = (i: number, patch: Partial<Line>) => set("lines", lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const input = (f: F) => {
    const val = v[f.key];
    const pick = (items: string[]) => <ListSelect items={items} value={val as string} onChange={(x) => set(f.key, x ?? "")} />;
    if (f.as === "category") return pick(lists.setupCategory);
    if (f.as === "partner") return pick(lists.partner);
    if (f.as === "mode") return pick(lists.paymentMode.filter((m) => m !== "Credit (Due)"));
    if (f.as === "number") return <Input type="number" step="any" name={f.key} defaultValue={(val as number) ?? ""} onChange={(e) => set(f.key, num(e.target.value))} required={f.required} />;
    if (f.as === "long") return <Textarea rows={2} name={f.key} value={(val as string) ?? ""} onChange={(e) => set(f.key, e.target.value)} required={f.required} />;
    return <Input type={f.as === "date" ? "date" : "text"} name={f.key} list={f.as === "supplier" ? "draft-suppliers" : undefined} value={(val as string) ?? ""} onChange={(e) => set(f.key, e.target.value)} required={f.required} />;
  };
  return (
    <Sheet open onOpenChange={(o) => !o && onClose()}>
      <SheetContent>
        <form
          className="flex h-full flex-col"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const res = await editDraft(r.id, v);
              if (!res.ok) return void toast.error(res.error);
              toast.success("Draft changed");
              router.refresh();
              onClose();
            });
          }}
        >
          <SheetHeader>
            <SheetTitle>Edit draft · {KIND_LABEL[r.kind].en}</SheetTitle>
            <SheetDescription>Still a draft after saving. Press Approve in the list to enter it.</SheetDescription>
          </SheetHeader>
          <div className="grid gap-4 overflow-y-auto p-5 sm:grid-cols-2">
            {FIELDS[r.kind].map((f) => (
              <Field key={f.key} label={f.en} ml={f.ml} required={f.required} className={f.as === "long" || f.as === "category" || f.as === "supplier" ? "sm:col-span-2" : undefined}>
                {input(f)}
              </Field>
            ))}
            <datalist id="draft-suppliers">{suppliers.map((s) => <option key={s} value={s} />)}</datalist>
            {r.kind === "fabric_bill" && (
              <div className="grid gap-3 sm:col-span-2">
                {lines.map((l, i) => (
                  // lines have no id of their own; the count is in the key so that removing one redraws the number boxes
                  <fieldset key={`${lines.length}-${i}`} className="grid grid-cols-2 gap-3 rounded-lg border p-3">
                    <Field label={`${i + 1}. Name`} className="col-span-2"><Input value={l.brand} onChange={(e) => setLine(i, { brand: e.target.value })} required /></Field>
                    <Field label="Shade"><Input value={l.shade ?? ""} onChange={(e) => setLine(i, { shade: e.target.value })} /></Field>
                    <Field label="Composition"><ListSelect items={lists.compositions} value={l.composition} onChange={(x) => setLine(i, { composition: x ?? "" })} /></Field>
                    <Field label="Type"><Input value={l.type ?? ""} onChange={(e) => setLine(i, { type: e.target.value })} /></Field>
                    <Field label="Unit"><ListSelect items={["metre", "piece"]} value={l.unit} onChange={(x) => setLine(i, { unit: x === "piece" ? "piece" : "metre" })} /></Field>
                    <Field label="Quantity"><Input type="number" step="any" defaultValue={l.qty} onChange={(e) => setLine(i, { qty: num(e.target.value) })} required /></Field>
                    <Field label="Cost"><Input type="number" step="any" defaultValue={l.rate} onChange={(e) => setLine(i, { rate: num(e.target.value) })} required /></Field>
                    <Field label="Selling price"><Input type="number" step="any" defaultValue={l.saleRate} onChange={(e) => setLine(i, { saleRate: num(e.target.value) })} required /></Field>
                    <Field label="Remarks"><Input value={l.remarks ?? ""} onChange={(e) => setLine(i, { remarks: e.target.value })} /></Field>
                    {lines.length > 1 && <Button type="button" variant="ghost" size="sm" className="col-span-2 justify-self-start text-destructive" onClick={() => set("lines", lines.filter((_, j) => j !== i))}><X /> Remove this item</Button>}
                  </fieldset>
                ))}
                <Button type="button" variant="outline" size="sm" className="justify-self-start" onClick={() => set("lines", [...lines, { ...lines[lines.length - 1], brand: "", shade: "" }])}><Plus /> Add an item</Button>
              </div>
            )}
          </div>
          <SheetFooter className="flex-row border-t">
            <Button type="button" variant="outline" className="ml-auto" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={busy}>{busy && <Loader2 className="animate-spin" />} Save draft</Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

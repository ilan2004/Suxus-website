"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createRequest, searchCatalogue, type CatalogueHit } from "@/lib/actions/procurement";

type Picked = { id: number | null; code: string; desc: string; supplierName: string; supplierId: number | null; thumb: string | null; type?: string };
const TYPE: Record<string, string> = { confirmed_fabric_code: "confirmed code", pending_identifier: "code — supplier to confirm", swatch_number_only: "swatch number" };

export function NewRequestForm({
  suppliers,
  item,
  forOrder,
  catalogueOn,
}: {
  suppliers: { id: number; name: string }[];
  item: { id: number; code: string | null; collection: string | null; thumb: string | null; type: string; supplierName: string; supplierId: number | null; sourcePdf: string; page: number } | null;
  forOrder: { kind: "order" | "web"; id: number; label: string } | null;
  catalogueOn: boolean;
}) {
  const router = useRouter();
  const [picked, setPicked] = React.useState<Picked | null>(
    item ? { id: item.id, code: item.code ?? "", desc: [item.collection, `${item.sourcePdf} p${item.page}`].filter(Boolean).join(" · "), supplierName: item.supplierName, supplierId: item.supplierId, thumb: item.thumb, type: item.type } : null,
  );
  const [q, setQ] = React.useState("");
  const [hits, setHits] = React.useState<CatalogueHit[]>([]);
  const [searching, setSearching] = React.useState(false);
  const [byHand, setByHand] = React.useState(!catalogueOn);
  const [hand, setHand] = React.useState({ code: "", supplierName: "", supplierId: null as number | null, desc: "" });
  const [metres, setMetres] = React.useState("");
  const [note, setNote] = React.useState("");
  const [pending, start] = React.useTransition();

  React.useEffect(() => {
    if (!q.trim() || byHand) return void setHits([]);
    let live = true;
    setSearching(true);
    const t = setTimeout(async () => {
      const r = await searchCatalogue(q);
      if (live) setHits(r), setSearching(false);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, byHand]);

  const fabric = byHand ? (hand.code && hand.supplierName ? { id: null, code: hand.code, desc: hand.desc, supplierName: hand.supplierName, supplierId: hand.supplierId, thumb: null } : null) : picked;
  const submit = () =>
    start(async () => {
      if (!fabric) return void toast.error("Choose the fabric");
      const r = await createRequest({
        catalogueItemId: fabric.id,
        fabricCode: fabric.code,
        fabricDesc: fabric.desc || undefined,
        supplierId: fabric.supplierId,
        supplierName: fabric.supplierName,
        metres: Number(metres),
        orderId: forOrder?.kind === "order" ? forOrder.id : null,
        webOrderId: forOrder?.kind === "web" ? forOrder.id : null,
        note: note || undefined,
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success(`${r.data.reqNo} — now ask the supplier`);
      router.push(`/procurement/${r.data.id}`);
    });

  return (
    <div className="grid max-w-3xl gap-4">
      <section className="grid gap-3 rounded-xl border bg-card p-4">
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">1 · Fabric <span className="ml">തുണി</span></h2>
          {catalogueOn && (
            <button type="button" className="text-sm underline" onClick={() => setByHand(!byHand)} data-testid="toggle-hand">
              {byHand ? "Choose from a supplier catalogue" : "Not in a catalogue — type it"}
            </button>
          )}
        </div>
        {byHand ? (
          <div className="grid gap-2 sm:grid-cols-2">
            <input placeholder="Supplier's fabric code" value={hand.code} onChange={(e) => setHand({ ...hand, code: e.target.value })} className="h-11 rounded-md border bg-background px-3" data-testid="hand-code" />
            <select value={hand.supplierId ?? ""} onChange={(e) => { const s = suppliers.find((x) => x.id === Number(e.target.value)); setHand({ ...hand, supplierId: s?.id ?? null, supplierName: s?.name ?? hand.supplierName }); }} className="h-11 rounded-md border bg-background px-3">
              <option value="">Supplier from the list…</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <input placeholder="or supplier name" value={hand.supplierName} onChange={(e) => setHand({ ...hand, supplierName: e.target.value, supplierId: null })} className="h-11 rounded-md border bg-background px-3" data-testid="hand-supplier" />
            <input placeholder="Colour / quality (optional)" value={hand.desc} onChange={(e) => setHand({ ...hand, desc: e.target.value })} className="h-11 rounded-md border bg-background px-3" />
          </div>
        ) : picked ? (
          <div className="flex items-center gap-3 rounded-lg border p-2" data-testid="picked">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {picked.thumb && <img src={picked.thumb} alt="" className="h-16 w-24 rounded object-cover" />}
            <div className="min-w-0 flex-1">
              <p className="text-lg font-semibold">{picked.code}</p>
              <p className="truncate text-sm text-muted-foreground">{picked.supplierName} · {picked.desc}</p>
              {picked.type && picked.type !== "confirmed_fabric_code" && <p className="text-xs text-warning">{TYPE[picked.type] ?? picked.type} — confirm the code with the supplier</p>}
            </div>
            <button type="button" className="text-sm underline" onClick={() => setPicked(null)}>Change</button>
          </div>
        ) : (
          <div className="grid gap-2">
            <label className="flex h-12 items-center gap-2 rounded-md border bg-background px-3">
              <Search className="size-5 text-muted-foreground" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Type the code: V-25, 52003, Globus…" className="h-full flex-1 bg-transparent text-lg outline-none" data-testid="cat-search" />
              {searching && <Loader2 className="size-4 animate-spin" />}
            </label>
            <div className="grid max-h-96 gap-1 overflow-y-auto">
              {hits.map((h) => (
                <button key={h.id} type="button" onClick={() => setPicked({ id: h.id, code: h.code ?? "", desc: [h.collection, `${h.sourcePdf} p${h.page}`].filter(Boolean).join(" · "), supplierName: h.supplierName, supplierId: h.supplierId, thumb: h.thumb, type: h.type })} className="flex items-center gap-3 rounded-lg border p-2 text-left hover:bg-accent" data-testid="cat-hit">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {h.thumb ? <img src={h.thumb} alt="" className="h-12 w-16 rounded object-cover" /> : <span className="h-12 w-16 rounded bg-muted" />}
                  <span className="min-w-0 flex-1">
                    <b>{h.code}</b> <span className="text-sm text-muted-foreground">· {h.supplierName}{h.label !== "Original" ? ` (${h.label})` : ""}</span>
                    <span className="block truncate text-xs text-muted-foreground">{h.collection} · {TYPE[h.type] ?? h.type}</span>
                  </span>
                </button>
              ))}
              {q && !searching && !hits.length && <p className="text-sm text-muted-foreground">Not found in the catalogues — use &quot;type it&quot;.</p>}
            </div>
          </div>
        )}
      </section>
      <section className="grid gap-3 rounded-xl border bg-card p-4">
        <h2 className="font-semibold">2 · How much, for whom <span className="ml">എത്ര മീറ്റർ, ആർക്ക്</span></h2>
        <label className="grid gap-1">
          <span className="text-sm">Metres needed <span className="ml">മീറ്റർ</span></span>
          <input inputMode="decimal" value={metres} onChange={(e) => setMetres(e.target.value)} placeholder="e.g. 1.6" className="h-12 w-40 rounded-md border bg-background px-3 text-lg" data-testid="metres" />
        </label>
        <p className="text-sm">{forOrder ? <>For <b data-testid="for-order">{forOrder.label}</b></> : <span className="text-muted-foreground">Not linked to an order (open the stitching order and use &quot;Ask supplier for fabric&quot; to link it).</span>}</p>
        <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional)" className="min-h-16 rounded-md border bg-background p-2 text-sm" />
      </section>
      <Button size="lg" disabled={pending || !fabric || !(Number(metres) > 0)} onClick={submit} data-testid="create-request">
        {pending && <Loader2 className="animate-spin" />} Save — then ask the supplier
      </Button>
    </div>
  );
}

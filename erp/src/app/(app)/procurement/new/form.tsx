"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { Loader2, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { createRequest, searchCatalogue, type CatalogueHit } from "@/lib/actions/procurement";
import { NO_SUPPLIER } from "@/lib/supplier-map";

type Picked = { id: number | null; code: string; desc: string; supplierName: string; supplierId: number | null; brand: string | null; catalogue: string | null; quality: string | null; pending: boolean; thumb: string | null; type?: string };
const TYPE: Record<string, string> = { confirmed_fabric_code: "confirmed code", pending_identifier: "code — supplier to confirm", swatch_number_only: "swatch number" };

export function NewRequestForm({
  suppliers,
  item,
  forOrder,
  bulkOrders,
  catalogueOn,
}: {
  suppliers: { id: number; name: string }[];
  item: { id: number; code: string | null; collection: string | null; thumb: string | null; type: string; supplierMasterName: string | null; supplierId: number | null; brandName: string | null; catalogueName: string | null; assignment: string; sourcePdf: string; page: number } | null;
  forOrder: { kind: "order" | "web" | "bulk"; id: number; label: string } | null;
  bulkOrders: { id: number; orderNo: string; institution: string }[];
  catalogueOn: boolean;
}) {
  const router = useRouter();
  const [picked, setPicked] = React.useState<Picked | null>(
    item ? { id: item.id, code: item.code ?? "", desc: `${item.sourcePdf} p${item.page}`, supplierName: item.assignment === "assigned" ? (item.supplierMasterName ?? NO_SUPPLIER) : NO_SUPPLIER, supplierId: item.assignment === "assigned" ? item.supplierId : null, brand: item.brandName, catalogue: item.catalogueName, quality: item.collection, pending: item.assignment !== "assigned", thumb: item.thumb, type: item.type } : null,
  );
  const [q, setQ] = React.useState("");
  const [hits, setHits] = React.useState<CatalogueHit[]>([]);
  const [searching, setSearching] = React.useState(false);
  const [byHand, setByHand] = React.useState(!catalogueOn);
  const [hand, setHand] = React.useState({ code: "", supplierId: null as number | null, brand: "", catalogue: "", quality: "", desc: "" });
  const [metres, setMetres] = React.useState("");
  const [bulkId, setBulkId] = React.useState("");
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

  const fabric = byHand ? (hand.code && hand.supplierId ? { id: null, code: hand.code, desc: hand.desc, supplierName: suppliers.find((x) => x.id === hand.supplierId)?.name ?? "", supplierId: hand.supplierId, brand: hand.brand || null, catalogue: hand.catalogue || null, quality: hand.quality || null, pending: false, thumb: null } : null) : picked;
  const submit = () =>
    start(async () => {
      if (!fabric) return void toast.error("Choose the fabric");
      const r = await createRequest({
        catalogueItemId: fabric.id,
        // from a catalogue the server takes supplier, brand, catalogue, quality and code from the catalogue itself
        ...(fabric.id ? {} : { fabricCode: fabric.code, supplierId: fabric.supplierId, brandName: fabric.brand ?? undefined, catalogueName: fabric.catalogue ?? undefined, quality: fabric.quality ?? undefined }),
        fabricDesc: fabric.desc || undefined,
        metres: Number(metres),
        orderId: forOrder?.kind === "order" ? forOrder.id : null,
        webOrderId: forOrder?.kind === "web" ? forOrder.id : null,
        bulkOrderId: forOrder?.kind === "bulk" ? forOrder.id : bulkId ? Number(bulkId) : null,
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
            <select value={hand.supplierId ?? ""} onChange={(e) => setHand({ ...hand, supplierId: e.target.value ? Number(e.target.value) : null })} className="h-11 rounded-md border bg-background px-3" data-testid="hand-supplier">
              <option value="">Supplier (from the Suppliers list)…</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <input placeholder="Brand (e.g. Qmax World)" value={hand.brand} onChange={(e) => setHand({ ...hand, brand: e.target.value })} className="h-11 rounded-md border bg-background px-3" data-testid="hand-brand" />
            <input placeholder="Catalogue (e.g. Corporate Culture)" value={hand.catalogue} onChange={(e) => setHand({ ...hand, catalogue: e.target.value })} className="h-11 rounded-md border bg-background px-3" data-testid="hand-catalogue" />
            <input placeholder="Quality (e.g. CHEMISTRY, 2/60s PC)" value={hand.quality} onChange={(e) => setHand({ ...hand, quality: e.target.value })} className="h-11 rounded-md border bg-background px-3 sm:col-span-2" data-testid="hand-quality" />
            <input placeholder="Colour / shade note (optional)" value={hand.desc} onChange={(e) => setHand({ ...hand, desc: e.target.value })} className="h-11 rounded-md border bg-background px-3 sm:col-span-2" />
          </div>
        ) : picked ? (
          <div className="flex items-center gap-3 rounded-lg border p-2" data-testid="picked">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {picked.thumb && <img src={picked.thumb} alt="" className="h-16 w-24 rounded object-cover" />}
            <div className="min-w-0 flex-1">
              <p className="text-lg font-semibold">{picked.code}</p>
              <p className="text-sm" data-testid="picked-supplier">Supplier: <b className={picked.pending ? "text-warning" : ""}>{picked.supplierName}</b></p>
              <p className="truncate text-sm text-muted-foreground" data-testid="picked-identity">{[picked.brand && `Brand ${picked.brand}`, picked.catalogue, picked.quality].filter(Boolean).join(" · ")} · {picked.desc}</p>
              {picked.pending && <p className="text-xs text-warning">Supplier not assigned for this catalogue — you can save the request, but it cannot be ordered until the owner assigns a supplier.</p>}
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
                <button key={h.id} type="button" onClick={() => setPicked({ id: h.id, code: h.code ?? "", desc: `${h.sourcePdf} p${h.page}`, supplierName: h.assignment === "assigned" ? (h.supplierMasterName ?? NO_SUPPLIER) : NO_SUPPLIER, supplierId: h.assignment === "assigned" ? h.supplierId : null, brand: h.brandName, catalogue: h.catalogueName, quality: h.collection, pending: h.assignment !== "assigned", thumb: h.thumb, type: h.type })} className="flex items-center gap-3 rounded-lg border p-2 text-left hover:bg-accent" data-testid="cat-hit">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {h.thumb ? <img src={h.thumb} alt="" className="h-12 w-16 rounded object-cover" /> : <span className="h-12 w-16 rounded bg-muted" />}
                  <span className="min-w-0 flex-1">
                    <b>{h.code}</b> <span className="text-sm text-muted-foreground">· {h.assignment === "assigned" ? (h.supplierMasterName ?? NO_SUPPLIER) : NO_SUPPLIER} · {h.brandName ?? "—"}{h.label !== "Original" ? ` (${h.label})` : ""}</span>
                    <span className="block truncate text-xs text-muted-foreground">{[h.catalogueName, h.collection].filter(Boolean).join(" · ")} · {TYPE[h.type] ?? h.type}</span>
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
        <p className="text-sm">{forOrder ? <>For <b data-testid="for-order">{forOrder.label}</b></> : <span className="text-muted-foreground">Not linked to an order (open the stitching order and use &quot;Ask supplier for fabric&quot; to link it) — or choose a school Bulk Order below.</span>}</p>
        {!forOrder && (
          <label className="grid gap-1">
            <span className="text-sm">School Bulk Order <span className="ml">സ്കൂൾ ഓർഡർ</span> <span className="text-xs text-muted-foreground">— each Bulk Order is its own group: its metres are never added to another school&apos;s or another order&apos;s</span></span>
            <select value={bulkId} onChange={(e) => setBulkId(e.target.value)} className="h-11 rounded-md border bg-background px-3" data-testid="bulk-select">
              <option value="">Not for a school Bulk Order</option>
              {bulkOrders.map((b) => <option key={b.id} value={b.id}>{b.institution} — {b.orderNo}</option>)}
            </select>
          </label>
        )}
        <textarea value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional) — only the owner / partners can read notes; never write prices" className="min-h-16 rounded-md border bg-background p-2 text-sm" />
      </section>
      <Button size="lg" disabled={pending || !fabric || !(Number(metres) > 0)} onClick={submit} data-testid="create-request">
        {pending && <Loader2 className="animate-spin" />} Save — then ask the supplier
      </Button>
    </div>
  );
}

"use client";

import { stockLevel } from "@/lib/stock-level";
import * as React from "react";
import { useRouter } from "next/navigation";
import { Camera, FolderPlus, Loader2, Plus, ScanBarcode, Tag, Trash2 } from "lucide-react";
import { BarcodeScanner } from "@/components/app/barcode-scanner";
import { toast } from "sonner";
import { DataTable, type ColumnDef } from "@/components/app/data-table";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field } from "@/components/app/field";
import { ListSelect, SearchSelect } from "@/components/app/search-select";
import { deleteFabric, saveFabric, setCollection, type FabricInput } from "@/lib/actions/fabrics";
import { isPiece, perUnit, qty, unitOf } from "@/lib/units";
import { aboveMrp, autoMrp } from "@/lib/mrp";
import { cn, codePrefix, fmtDate, num, rupees, today } from "@/lib/utils";
import type { FabricRow } from "@/lib/queries";
import { DESCRIPTION_MAX, qualityKey, type QualityTexts } from "@/lib/item-description";
import { PhotoPicker, photosFrom, type PhotoItem } from "@/components/forms/photo-picker";
import type { ColourSuggestion } from "@/lib/colour-detect";
import { shadesOfHex } from "@/lib/shade-name";
import type { FabricAnalysis } from "@/lib/fabric-analysis";
import { PatternColourFields } from "@/components/forms/fabric-colour-fields";
import { PATTERNS, hasRepeat } from "@/lib/fabric-patterns";
import { StockDialog } from "@/components/forms/stock-dialogs";

/** A fabric row → the edit form's values. */
export function fabricToInput(f: FabricRow): FabricInput {
  return {
    ...f,
    composition: f.composition ?? "Other",
    unit: unitOf(f.unit),
    // an automatic MRP is not typed: left empty it follows the selling price
    mrp: f.mrpSource === "auto" ? null : f.mrp,
    pattern: (PATTERNS as readonly string[]).includes(f.pattern ?? "") ? (f.pattern as FabricInput["pattern"]) : null,
    patternMmSource: f.patternMmSource === "card" || f.patternMmSource === "hand" ? f.patternMmSource : null,
    colourSources: (f.colourSources ?? []).map((x) => (x === "hand" ? "hand" : "auto")),
    photos: undefined,
  };
}

/** What goes into the measurement log for one analysed photo. */
function logOf(a: FabricAnalysis) {
  return {
    imageWidth: a.width,
    imageHeight: a.height,
    cardFound: !!a.card,
    cardLongPx: a.card ? Math.round(a.card.longPx * 10) / 10 : null,
    cardShortPx: a.card ? Math.round(a.card.shortPx * 10) / 10 : null,
    mmPerPx: a.mmPerPx,
    periodPx: a.pattern?.periodPx ?? null,
    repeatAxis: a.pattern?.axis ?? null,
    repeatCount: a.pattern?.repeatCount ?? null,
    repeatStrength: a.pattern?.strength ?? null,
    patternMm: a.pattern?.mm ?? null,
    colours: a.colours,
  };
}

export function FabricsView({
  rows,
  suppliers,
  lists,
  compositions,
  lowStock,
  showCost,
  photosEnabled,
  stockEnabled = false,
  texts,
}: {
  /** Item description of each Brand / Quality */
  texts: QualityTexts;
  photosEnabled: boolean;
  /** Add stock (the database has it): "+ Stock" on each row, Scan opens Add stock */
  stockEnabled?: boolean;
  rows: FabricRow[];
  suppliers: { id: number; name: string }[];
  lists: { fabricType: string[]; colourFamily: string[]; partner: string[]; mrpPct?: number };
  compositions: { name: string; prefix: string }[];
  lowStock: number;
  showCost: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = React.useState<FabricInput | null>(null);
  const [showInactive, setShowInactive] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<number>>(new Set());
  const [camera, setCamera] = React.useState(false);
  const [grouping, setGrouping] = React.useState(false);
  const qualities = React.useMemo(() => ({ texts, counts: qualityCounts(rows) }), [texts, rows]);
  const collections = [...new Set(rows.map((r) => r.collection).filter((c): c is string => !!c))].sort();
  /** Add stock dialog — `scan` = opened from a barcode scan (offers "Save & scan next"). */
  const [adding, setAdding] = React.useState<{ id: number; scan: boolean } | null>(null);

  const [patternFilter, setPatternFilter] = React.useState<string>("all");
  // newest stock first (entered or stock added most recently), so what was just brought in is on page 1 to edit
  const data = rows
    .filter((r) => (showInactive || r.active) && (patternFilter === "all" || (patternFilter === "none" ? !r.pattern : r.pattern === patternFilter)))
    .sort((a, b) => String(b.lastIn ?? "").localeCompare(String(a.lastIn ?? "")) || b.id - a.id);
  /** The item details that are still empty; "incomplete" only when less than 90 % is filled (nothing is blocked). */
  const missing = (r: FabricRow) =>
    (
      [
        ["photo", r.photoUrls?.length > 0],
        ["sale rate", r.saleRate > 0],
        ["type", !!r.type],
        ["shade", !!r.shade],
        ["colour family", !!r.colourFamily],
        ["composition", !!r.composition && r.composition !== "Other"],
        ["pattern", !!r.pattern],
        ["colour", !!r.dominantHex],
        ["MRP", (r.mrp ?? 0) > 0],
        ["supplier", !!r.supplierId],
        ...(hasRepeat(r.pattern) ? ([["pattern size", r.patternMm != null]] as [string, boolean][]) : []),
      ] as [string, boolean][]
    )
      .filter(([, ok]) => !ok)
      .map(([k]) => k);
  const fields = (r: FabricRow) => (hasRepeat(r.pattern) ? 11 : 10);
  const incomplete = (r: FabricRow) => missing(r).length / fields(r) > 0.1;
  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const columns: ColumnDef<FabricRow>[] = [
    {
      id: "sel",
      header: () => (
        <input
          type="checkbox"
          aria-label="Select all"
          className="size-4 accent-[var(--primary)]"
          checked={data.length > 0 && data.every((r) => selected.has(r.id))}
          onChange={(e) => setSelected(e.target.checked ? new Set(data.map((r) => r.id)) : new Set())}
        />
      ),
      cell: ({ row }) => (
        <input
          type="checkbox"
          data-no-row-click
          aria-label="Select"
          className="size-4 accent-[var(--primary)]"
          checked={selected.has(row.original.id)}
          onChange={() => toggle(row.original.id)}
        />
      ),
      enableSorting: false,
    },
    {
      accessorKey: "code",
      header: "Code",
      cell: ({ row }) => (
        <span className="flex items-center gap-2.5">
          {row.original.thumbnailUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={row.original.thumbnailUrl} alt="" loading="lazy" className="size-10 shrink-0 rounded-lg object-cover" />
          ) : (
            <span className="size-10 shrink-0 rounded-lg bg-muted" />
          )}
          <span className="font-mono text-xs font-medium">
            {row.original.code}
            {!row.original.active && <Badge variant="outline" className="ml-2">Inactive</Badge>}
            {row.original.broughtInBy && (
              <Badge variant="gold" className="ml-2 font-sans" title="Opening stock">
                {row.original.broughtInBy.split(" ")[0]}
              </Badge>
            )}
          </span>
        </span>
      ),
    },
    {
      accessorKey: "brand",
      header: "Fabric",
      cell: ({ row }) => (
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            {row.original.dominantHex && <span className="size-3 shrink-0 rounded-full border" style={{ background: row.original.dominantHex }} title={`Dominant colour ${row.original.dominantHex}`} />}
            <span className="font-medium">{row.original.brand}</span>
            {row.original.pattern && (
              <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] text-muted-foreground">
                {row.original.pattern}
                {hasRepeat(row.original.pattern) && row.original.patternMm != null ? ` · ${row.original.patternMm} mm` : ""}
              </span>
            )}
            {row.original.collection && (
              <Badge variant="gold" className="text-[10px]" title="Collection">
                {row.original.collection}
              </Badge>
            )}
            {incomplete(row.original) && (
              <span className="rounded-full border border-warning/50 px-1.5 py-0.5 text-[10px] text-warning" title={`Not filled in yet: ${missing(row.original).join(", ")}`}>
                incomplete · {missing(row.original).length}
              </span>
            )}
          </div>
          <div className="text-xs text-muted-foreground">{[row.original.type, row.original.shade].filter(Boolean).join(" · ")}</div>
        </div>
      ),
    },
    { accessorKey: "composition", header: "Composition", cell: ({ row }) => <span className="text-xs">{row.original.composition}</span> },
    { accessorKey: "saleRate", header: "Rate", meta: { align: "right" }, cell: ({ row }) => `${rupees(row.original.saleRate)}${perUnit(row.original.unit)}` },
    { accessorKey: "purchaseMtr", header: "Bought", meta: { align: "right" }, cell: ({ row }) => qty(row.original.purchaseMtr, row.original.unit) },
    { accessorKey: "soldMtr", header: "Sold", meta: { align: "right" }, cell: ({ row }) => qty(row.original.soldMtr, row.original.unit) },
    {
      accessorKey: "balanceMtr",
      header: "Balance",
      meta: { align: "right" },
      cell: ({ row }) => {
        const r = row.original;
        const pct = r.purchaseMtr > 0 ? Math.max(0, Math.min(100, (r.balanceMtr / r.purchaseMtr) * 100)) : 0;
        // red only when nothing is left; yellow only for uniform cloth below the Settings level
        const level = stockLevel(r, lowStock);
        return (
          <div className="ml-auto w-24">
            <div className={cn("font-semibold", level === "low" && "text-warning", level === "out" && "text-destructive")}>{qty(r.balanceMtr, r.unit)}</div>
            {level === "out" ? (
              <div className="mt-0.5 text-[10px] font-semibold uppercase tracking-wide text-destructive">No stock · തീർന്നു</div>
            ) : (
              <div className="mt-1 h-1 rounded-full bg-muted">
                <div className={cn("h-1 rounded-full", level === "low" ? "bg-warning" : "bg-success")} style={{ width: `${pct}%` }} />
              </div>
            )}
          </div>
        );
      },
    },
    ...(showCost
      ? ([{ accessorKey: "stockValue", header: "Value", meta: { align: "right" }, cell: ({ row }) => rupees(row.original.stockValue) }] as ColumnDef<FabricRow>[])
      : []),
    ...(!stockEnabled ? [] : [{
      id: "addStock",
      header: () => <span className="sr-only">Add stock</span>,
      enableSorting: false,
      cell: ({ row }) => (
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-no-row-click
          className="h-7 gap-1 px-2 text-xs"
          title="Add stock · സ്റ്റോക്ക് ചേർക്കുക"
          onClick={(e) => {
            e.stopPropagation();
            setAdding({ id: row.original.id, scan: false });
          }}
        >
          <Plus className="size-3.5" /> Stock
        </Button>
      ),
    } as ColumnDef<FabricRow>]),
  ];

  return (
    <>
      <DataTable
        columns={columns}
        data={data}
        searchPlaceholder="Search code, brand, shade, barcode…"
        rowHref={(r) => `/fabrics/${r.id}`}
        toolbar={
          <>
            <select
              aria-label="Filter by pattern"
              value={patternFilter}
              onChange={(e) => setPatternFilter(e.target.value)}
              className="h-9 rounded-md border border-input bg-card px-2 text-sm"
            >
              <option value="all">All patterns</option>
              {PATTERNS.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
              <option value="none">Pattern not set</option>
            </select>
            <Label className="mr-2 text-xs text-muted-foreground">
              <Switch checked={showInactive} onCheckedChange={setShowInactive} /> Show inactive
            </Label>
            <Button variant="outline" onClick={() => setCamera(true)}>
              <ScanBarcode /> Scan
            </Button>
            <Button
              variant="outline"
              disabled={!selected.size}
              onClick={() => window.open(`/print/labels?per=stock&ids=${[...selected].join(",")}`, "_blank")}
            >
              <Tag /> Print labels {selected.size > 0 && `(${selected.size})`}
            </Button>
            <Button variant="outline" disabled={!selected.size} onClick={() => setGrouping(true)} data-testid="collection-open">
              <FolderPlus /> Collection {selected.size > 0 && `(${selected.size})`}
            </Button>
            <Button onClick={() => setEditing({ brand: "", composition: "Linen", purchaseDate: today(), purchaseMtr: 0, costPerMtr: 0, saleRate: 0, active: true })}>
              <Plus /> Add fabric
            </Button>
          </>
        }
        empty="No fabric in stock yet — add the first roll."
      />
      <BarcodeScanner
        open={camera}
        onClose={() => setCamera(false)}
        title={stockEnabled ? "Scan a fabric to add stock" : "Scan to find a fabric"}
        onResult={(code) => {
          const q = code.trim().toLowerCase();
          const f = rows.find((r) => r.code.toLowerCase() === q || (r.barcode && r.barcode.toLowerCase() === q));
          setCamera(false);
          // Known fabric → straight into its Add stock form, cursor in Metres (fast while unloading a delivery)
          if (f) {
            if (stockEnabled) setAdding({ id: f.id, scan: true });
            else router.push(`/fabrics/${f.id}`);
          }
          else {
            toast.info(`New barcode ${code} — add the fabric`);
            setEditing({ brand: "", composition: "Linen", barcode: code, purchaseDate: today(), purchaseMtr: 0, costPerMtr: 0, saleRate: 0, active: true });
          }
        }}
      />
      {grouping && (
        <CollectionDialog
          fabrics={rows.filter((r) => selected.has(r.id))}
          collections={collections}
          onClose={() => setGrouping(false)}
          onSaved={() => {
            setGrouping(false);
            setSelected(new Set());
            router.refresh();
          }}
        />
      )}
      <StockDialog
        mode="add"
        fabric={adding ? (rows.find((r) => r.id === adding.id) ?? null) : null}
        onClose={() => setAdding(null)}
        suppliers={suppliers}
        showCost={showCost}
        onScanNext={adding?.scan ? () => setCamera(true) : undefined}
      />
      <FabricSheet
        value={editing}
        onClose={() => setEditing(null)}
        suppliers={suppliers}
        lists={lists}
        compositions={compositions}
        showCost={showCost}
        photosEnabled={photosEnabled}
        onSaved={() => router.refresh()}
        row={editing && "id" in editing ? rows.find((r) => r.id === editing.id) : undefined}
        stockEnabled={stockEnabled}
        qualities={qualities}
      />
    </>
  );
}

export type Qualities = { texts: QualityTexts; counts: Record<string, number> };
/** How many active fabrics each Brand / Quality has. */
export function qualityCounts(rows: { brand: string; active: boolean }[]) {
  const n: Record<string, number> = {};
  for (const r of rows) if (r.active) n[qualityKey(r.brand)] = (n[qualityKey(r.brand)] ?? 0) + 1;
  return n;
}

/** Item description: the text customers read on the website — for the whole quality, or for this fabric only. */
function DescriptionField({ brand, scope, onScope, text, onText, count, newQuality }: { brand: string; scope: "quality" | "fabric"; onScope: (s: "quality" | "fabric") => void; text: string; onText: (t: string | null) => void; count: number; newQuality: boolean }) {
  const name = brand.trim() || "this Brand / Quality";
  return (
    <Field
      label="Item description"
      ml="വെബ്‌സൈറ്റിൽ കാണിക്കുന്ന വിവരണം"
      htmlFor="item-description"
      className="sm:col-span-2"
      hint={
        newQuality && text
          ? `New name: this text will be saved for “${name}” too. Clear it if it does not fit.`
          : scope === "quality"
            ? `Customers see this on suxus.shop, on every shade and piece of “${name}”${count > 1 ? ` (${count} fabrics)` : ""}.`
            : "Customers see this on suxus.shop for this fabric only. Empty = the text of its quality."
      }
    >
      <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Item description for">
        {(["quality", "fabric"] as const).map((s) => (
          <Button
            key={s}
            type="button"
            role="radio"
            aria-checked={scope === s}
            variant={scope === s ? "default" : "outline"}
            className="h-auto min-h-11 flex-col gap-0 whitespace-normal py-1.5 leading-tight"
            onClick={() => {
              if (s === scope) return;
              onScope(s);
              onText(null); // each choice shows its own saved text
            }}
          >
            {s === "quality" ? "All of this quality" : "Only this fabric"}
            <span className={cn("ml text-xs", scope === s && "text-primary-foreground/80!")}>{s === "quality" ? "ഈ ഇനം മുഴുവൻ" : "ഈ തുണി മാത്രം"}</span>
          </Button>
        ))}
      </div>
      {/* 16 px on phones, so the page does not zoom in when typing starts */}
      <Textarea id="item-description" value={text} onChange={(e) => onText(e.target.value)} rows={7} maxLength={DESCRIPTION_MAX} className="min-h-44 text-base leading-relaxed sm:text-sm" placeholder="What the cloth is, how it feels, what it suits, how it is sold" />
    </Field>
  );
}

export function FabricSheet({
  value,
  onClose,
  suppliers,
  lists,
  compositions,
  showCost,
  onSaved,
  row,
  stockEnabled = false,
  photosEnabled,
  qualities,
}: {
  photosEnabled: boolean;
  /** Item descriptions per Brand / Quality, and how many fabrics each quality has */
  qualities: Qualities;
  value: FabricInput | null;
  onClose: () => void;
  suppliers: { id: number; name: string }[];
  lists: { fabricType: string[]; colourFamily: string[]; partner: string[]; mrpPct?: number };
  compositions: { name: string; prefix: string }[];
  showCost: boolean;
  onSaved: () => void;
  row?: FabricRow;
  /** Bought is read-only after creation only once Add stock exists (otherwise it stays editable, as before) */
  stockEnabled?: boolean;
}) {
  const [v, setV] = React.useState<FabricInput | null>(value);
  const [photos, setPhotos] = React.useState<PhotoItem[]>([]);
  const [scanBarcode, setScanBarcode] = React.useState(false);
  const [suggestion, setSuggestion] = React.useState<(ColourSuggestion & { applied: string[] }) | null>(null);
  const [cardStatus, setCardStatus] = React.useState<"found" | "not-found" | null>(null);
  /** Item description as typed (null = untouched: shows what is saved), and whom it is for */
  const [descTyped, setDescText] = React.useState<string | null>(null);
  const [descScope, setDescScope] = React.useState<"quality" | "fabric">("quality");
  const [pending, start] = React.useTransition();
  const photosRef = React.useRef(photos);
  photosRef.current = photos;
  /**
   * The main photo was analysed: fill pattern size and colours — except values set by hand, which are never
   * overwritten. No scale card → size left empty (colours are still sampled).
   */
  const applyAnalysis = React.useCallback((key: string, a: FabricAnalysis | null) => {
    const isMain = (photosRef.current[0]?.key ?? key) === key;
    if (!isMain || !a) return;
    setCardStatus(a.card || a.scanDpi ? "found" : "not-found");
    setV((cur) => {
      if (!cur) return cur;
      const next = { ...cur };
      if (cur.patternMmSource !== "hand") {
        // measured: a scale card in the photo, or a scan (its DPI gives the size)
        next.patternMm = (a.card || a.scanDpi) && a.pattern?.mm ? a.pattern.mm : null;
        next.patternMmSource = next.patternMm != null ? "card" : null;
      }
      // a scan shows the whole repeat clearly: stripes (one direction) or checks (both) fill an empty Pattern
      if (a.scanDpi && !cur.pattern && a.pattern && !a.pattern.large && a.pattern.strength >= 0.6 && a.pattern.mm) next.pattern = a.pattern.axis === "both" ? "Check" : "Stripe";
      const src = cur.colourSources ?? [];
      const now = [cur.dominantHex ?? null, cur.secondaryHexes?.[0] ?? null, cur.secondaryHexes?.[1] ?? null];
      const hex = now.map((h, i) => (src[i] === "hand" ? h : (a.colours[i]?.hex ?? null)));
      next.dominantHex = hex[0];
      next.secondaryHexes = [hex[1], hex[2]].filter((x): x is string => !!x);
      next.colourSources = [0, 1, 2].map((i) => (src[i] === "hand" ? "hand" : "auto")) as ("auto" | "hand")[];
      return next;
    });
  }, []);
  /** Fill Colour family / Shade from the photo — only fields that are still empty, so nothing typed is overwritten. */
  const applyColour = React.useCallback(
    (c: ColourSuggestion) => {
      setV((cur) => {
        if (!cur) return cur;
        const applied: string[] = [];
        const next = { ...cur };
        const fam = lists.colourFamily.includes(c.family) ? c.family : lists.colourFamily.includes(c.baseFamily) ? c.baseFamily : null;
        if (!cur.colourFamily && fam) {
          next.colourFamily = fam;
          applied.push("Colour family");
        }
        // a split may have left only a number there ("13" metres): that is not a shade
        if (!cur.shade || /^[\d.\s]+$/.test(cur.shade)) {
          next.shade = c.shade;
          applied.push("Shade");
        }
        setSuggestion((prev) => (prev ? prev : { ...c, applied }));
        return next;
      });
    },
    [lists.colourFamily],
  );
  React.useEffect(() => {
    setV(value);
    setPhotos(value?.id && row ? photosFrom(row.photoUrls ?? [], row.thumbUrls ?? [], row.photoOriginalUrls ?? []) : []);
    setSuggestion(null);
    setCardStatus(null);
    setDescText(null);
    setDescScope(value?.id && row?.itemDescription ? "fabric" : "quality");
  }, [value]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!v) return <Sheet open={false} />;
  const busy = photos.some((p) => p.status === "processing" || p.status === "uploading");
  const failed = photos.some((p) => p.status === "error");

  const set = <K extends keyof FabricInput>(k: K, val: FabricInput[K]) => setV((s) => (s ? { ...s, [k]: val } : s));
  const prefix = compositions.find((c) => c.name === v.composition)?.prefix ?? "OTH";
  // the code says one composition, the fabric is another (a scanned bill saved lycra as LIN-028)
  const recodeTo = v.id && row && showCost && prefix !== "OTH" && codePrefix(row.code) !== prefix ? prefix : null;

  // The text belongs to the Brand / Quality. When a fabric is renamed to a quality without a text, the one it had stays
  // in the box, so correcting a spelling does not lose it.
  const qualityText = qualities.texts[qualityKey(v.brand)] ?? "";
  const before = row && v.id ? (qualities.texts[qualityKey(row.brand)] ?? "") : "";
  const descText = descTyped ?? ((descScope === "fabric" ? row?.itemDescription : null) || qualityText || before);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return void toast.info("Photos are still uploading — one moment");
    if (failed) return void toast.error("A photo did not upload. Tap Retry on it, or remove it, then save.");
    if (!v.id && !v.pattern) return void toast.error("Choose the pattern · പാറ്റേൺ തിരഞ്ഞെടുക്കുക");
    start(async () => {
      const r = await saveFabric({
        ...v,
        recode: !!recodeTo && !!v.recode,
        // the same text as the quality's is not an "only this fabric" text; an unchanged text is not sent
        description:
          descScope === "fabric" && descText.trim() && descText.trim() !== qualityText
            ? { scope: "fabric", text: descText }
            : { scope: "quality", text: descScope === "quality" && descText.trim() !== qualityText ? descText : undefined },
        photos: photosEnabled ? photos.map((p) => ({ url: p.url!, thumb: p.thumb!, original: p.original ?? null, log: p.analysis ? logOf(p.analysis) : null })) : undefined,
      });
      if (!r.ok) return void toast.error(r.error);
      toast.success(v.id ? (row && r.data.code !== row.code ? `Code changed: ${row.code} → ${r.data.code}` : "Fabric updated") : `Fabric ${r.data.code} added`);
      onSaved();
      onClose();
    });
  };

  return (
    <Sheet open={!!value} onOpenChange={(o) => !o && onClose()}>
      <SheetContent>
        <form onSubmit={submit} className="flex h-full flex-col">
          <SheetHeader>
            <SheetTitle>{v.id ? `Edit ${row?.code ?? "fabric"}` : "Add fabric"}</SheetTitle>
            <SheetDescription>
              {v.id ? "തുണി വിവരം മാറ്റുക" : `New code will be ${prefix}-xxx · കോഡ് ഓട്ടോമാറ്റിക്`}
            </SheetDescription>
          </SheetHeader>
          <div className="grid gap-4 p-5 sm:grid-cols-2">
            <Field label="Photos" ml="ഫോട്ടോ" className="sm:col-span-2">
              {photosEnabled ? (
                <>
                  <PhotoPicker
                    value={photos}
                    onChange={setPhotos}
                    disabled={pending}
                    onColour={applyColour}
                    onAnalysis={applyAnalysis}
                    hint={
                      <p className="rounded-lg border border-primary/20 bg-primary/5 px-3 py-2 text-xs">
                        Lay the cloth flat and place a SUXUS scale card in one corner. Then take the photo.
                        <span className="ml block">തുണി നിവർത്തി വെച്ച്, ഒരു മൂലയിൽ SUXUS സ്കെയിൽ കാർഡ് വെക്കുക. എന്നിട്ട് ഫോട്ടോ എടുക്കുക.</span>
                        <span className="mt-1 block text-muted-foreground">Or scan the cloth (300–600 DPI, JPG) and use Upload scan — no card needed. · സ്കാൻ ചെയ്താൽ കാർഡ് വേണ്ട.</span>
                      </p>
                    }
                  />
                  {suggestion && (
                    <div className="flex items-center gap-2.5 rounded-lg border border-gold/50 bg-gold/10 px-3 py-2 text-xs">
                      <span className="size-7 shrink-0 rounded-md border" style={{ background: suggestion.hex }} />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">
                          From photo: {suggestion.shade} · {suggestion.pattern}
                        </span>
                        <span className="text-muted-foreground">
                          {suggestion.applied.length ? `Filled ${suggestion.applied.join(" & ")} — change if not right` : "Suggestion only — your entries were kept"}
                          <span className="ml"> · ശരിയല്ലെങ്കിൽ മാറ്റാം</span>
                        </span>
                      </span>
                      {!suggestion.applied.length && (
                        <button
                          type="button"
                          className="shrink-0 rounded-md border bg-card px-2 py-1 font-medium"
                          onClick={() => {
                            const fam = lists.colourFamily.includes(suggestion.family) ? suggestion.family : suggestion.baseFamily;
                            setV((cur) => (cur ? { ...cur, shade: suggestion.shade, colourFamily: lists.colourFamily.includes(fam) ? fam : cur.colourFamily } : cur));
                            setSuggestion({ ...suggestion, applied: ["Colour family", "Shade"] });
                          }}
                        >
                          Use
                        </button>
                      )}
                    </div>
                  )}
                </>
              ) : (
                <p className="rounded-lg border border-dashed p-3 text-xs text-muted-foreground">
                  Photo storage is not available right now. Saving works without photos.
                </p>
              )}
            </Field>
            <Field label="Brand / Quality" ml="ബ്രാൻഡ്" required className="sm:col-span-2">
              <Input value={v.brand} onChange={(e) => set("brand", e.target.value)} autoFocus required placeholder="e.g. Raymond Linen 60s" />
            </Field>
            <Field label="Composition" ml="ഘടന" required hint={v.id && !recodeTo ? "The code stays the same" : undefined}>
              <ListSelect items={[...new Set([...compositions.map((c) => c.name), ...(v.composition ? [v.composition] : [])])]} value={v.composition} onChange={(c) => set("composition", c ?? "Other")} />
              {recodeTo && (
                <label className="mt-2 flex items-start gap-2 rounded-lg border border-gold/50 bg-gold/10 px-3 py-2 text-xs">
                  <input type="checkbox" className="mt-0.5 size-4 shrink-0" checked={!!v.recode} onChange={(e) => set("recode", e.target.checked)} data-testid="recode" />
                  <span>
                    <span className="block font-medium">
                      Change the code {row!.code} to {recodeTo}-xxx
                    </span>
                    <span className="ml block">കോഡ് {recodeTo} ആക്കുക</span>
                    <span className="block text-muted-foreground">Stock, bills and photos stay. Print a new label if one is already on the roll.</span>
                  </span>
                </label>
              )}
            </Field>
            <Field label="Type" ml="തരം">
              <ListSelect items={lists.fabricType} value={v.type} onChange={(c) => set("type", c)} allowClear />
            </Field>
            <Field label="Shade / Colour" ml="ഷേഡ്">
              <Input value={v.shade ?? ""} onChange={(e) => set("shade", e.target.value)} placeholder="e.g. Sea Green" />
            </Field>
            <Field label="Colour family" ml="കളർ വിഭാഗം">
              <ListSelect items={lists.colourFamily} value={v.colourFamily} onChange={(c) => set("colourFamily", c)} allowClear />
            </Field>
            <ShadeChoices hex={suggestion?.hex ?? v.dominantHex ?? null} shade={v.shade ?? null} pattern={v.pattern && !/^plain/i.test(v.pattern) ? v.pattern : null} onPick={(shade, family) => setV((cur) => (cur ? { ...cur, shade, colourFamily: lists.colourFamily.includes(family) ? family : cur.colourFamily } : cur))} />
            <PatternColourFields
              v={v}
              required={!v.id}
              cardStatus={cardStatus}
              photo={photos[0]?.status === "done" || photos[0]?.preview ? (photos[0]?.preview ?? photos[0]?.url ?? null) : null}
              onChange={(patch) => setV((cur) => (cur ? ({ ...cur, ...patch } as FabricInput) : cur))}
            />
            <Field label="Collection" ml="കളക്ഷൻ" hint="Optional — fabrics shown together, e.g. European Pure Linen">
              <Input value={v.collection ?? ""} onChange={(e) => set("collection", e.target.value)} maxLength={60} aria-label="Collection" />
            </Field>
            <Field label="Barcode no." ml="ബാർകോഡ്" hint="Leave empty to use the fabric code on labels">
              <div className="flex gap-2">
                <Input value={v.barcode ?? ""} onChange={(e) => set("barcode", e.target.value)} placeholder="Scan or type" className="flex-1" />
                <Button type="button" variant="outline" size="icon" onClick={() => setScanBarcode(true)} aria-label="Scan barcode with camera">
                  <Camera />
                </Button>
              </div>
              <BarcodeScanner
                open={scanBarcode}
                onClose={() => setScanBarcode(false)}
                title="Scan the roll's barcode"
                onResult={(code) => {
                  set("barcode", code);
                  setScanBarcode(false);
                  toast.success(`Barcode ${code} added`);
                }}
              />
            </Field>
            <Field label="Supplier" ml="സപ്ലയർ">
              <SearchSelect
                options={suppliers.map((s) => ({ value: String(s.id), label: s.name }))}
                value={v.supplierId ? String(v.supplierId) : null}
                onChange={(s) => set("supplierId", s ? Number(s) : null)}
                allowClear
                placeholder="Optional"
              />
            </Field>
            <Field label="Purchase date" ml="വാങ്ങിയ തീയതി">
              <Input type="date" value={v.purchaseDate ?? ""} onChange={(e) => set("purchaseDate", e.target.value)} />
            </Field>
            <Field label="Unit" ml="അളവ്" hint={isPiece(v.unit) ? "Sold whole — gift boxes and other items (whole numbers)" : "Cloth sold by the metre"}>
              <div className="flex gap-2" role="radiogroup" aria-label="Unit">
                {(["metre", "piece"] as const).map((u) => (
                  <Button key={u} type="button" size="sm" role="radio" aria-checked={unitOf(v.unit) === u} variant={unitOf(v.unit) === u ? "default" : "outline"} onClick={() => set("unit", u)}>
                    {u === "metre" ? "Metre · മീറ്റർ" : "Piece · എണ്ണം"}
                  </Button>
                ))}
              </div>
            </Field>
            {v.id && stockEnabled ? (
              // Bought is never typed again after the first entry — the app adds receipts and corrections to it
              <Field label="Bought (total)" ml="വാങ്ങിയത്" hint="Use “+ Stock” for new stock, “Adjust stock” for corrections">
                <div className="flex h-9 items-center rounded-md border bg-muted/40 px-3 text-sm tabular-nums">{qty(Number(v.purchaseMtr ?? 0), v.unit)}</div>
              </Field>
            ) : (
              <Field label={isPiece(v.unit) ? "Purchased pieces" : "Purchased metres"} ml={isPiece(v.unit) ? "വാങ്ങിയ എണ്ണം" : "വാങ്ങിയ മീറ്റർ"}>
                <Input type="number" step={isPiece(v.unit) ? "1" : "0.01"} min={0} inputMode={isPiece(v.unit) ? "numeric" : "decimal"} value={v.purchaseMtr ?? ""} onChange={(e) => set("purchaseMtr", e.target.value as unknown as number)} />
              </Field>
            )}
            {showCost && (
              <Field label={isPiece(v.unit) ? "Cost / piece" : "Cost / metre"} ml="മുടക്ക്" hint={
                  Number(v.costPerMtr) > 0
                    ? `Incl. 5% GST ${rupees(Math.round(Number(v.costPerMtr) * 1.05 * 100) / 100, true)}${perUnit(v.unit)} (12%: ${rupees(Math.round(Number(v.costPerMtr) * 1.12 * 100) / 100, true)}) · total ${rupees(Number(v.purchaseMtr || 0) * Number(v.costPerMtr || 0))}`
                    : `Total cost ${rupees(Number(v.purchaseMtr || 0) * Number(v.costPerMtr || 0))}`
                }>
                <Input type="number" step="0.01" min={0} value={v.costPerMtr ?? ""} onChange={(e) => set("costPerMtr", e.target.value as unknown as number)} />
              </Field>
            )}
            <Field label={isPiece(v.unit) ? "Sale rate / piece" : "Sale rate / metre"} ml="വിൽപ്പന റേറ്റ്" required>
              <Input type="number" step="0.01" min={0} value={v.saleRate ?? ""} onChange={(e) => set("saleRate", e.target.value as unknown as number)} />
            </Field>
            {(() => {
              // MRP: the supplier's / typed one, or automatic (selling price + Settings %)
              const typed = v.mrp != null && String(v.mrp) !== "" && Number(v.mrp) > 0 ? Number(v.mrp) : null;
              const auto = autoMrp(Number(v.saleRate || 0), lists.mrpPct ?? 20);
              const shown = typed ?? auto;
              const over = aboveMrp(Number(v.saleRate || 0), shown);
              return (
                <Field
                  label={isPiece(v.unit) ? "MRP / piece" : "MRP / metre"}
                  ml="എം.ആർ.പി"
                  error={over ? `Selling price ₹${v.saleRate} is above the MRP ₹${shown} · വില MRP-യേക്കാൾ കൂടുതൽ` : undefined}
                  hint={typed == null ? (auto ? `Empty = automatic ₹${auto} (selling price + ${lists.mrpPct ?? 20}%)` : "Empty = automatic from the selling price") : row?.mrpSource === "supplier" && row.mrp === typed ? "From the supplier's bill" : "Printed on the label"}
                >
                  <Input type="number" step="0.01" min={0} value={v.mrp ?? ""} placeholder={auto ? String(auto) : ""} onChange={(e) => set("mrp", (e.target.value === "" ? null : e.target.value) as unknown as number)} aria-label="MRP" />
                </Field>
              );
            })()}
            {isPiece(v.unit) && (
              <Field label="Length per piece (m)" ml="ഒരു പീസിന്റെ നീളം" hint="e.g. 2.25 — shown on the website, label and bill. Empty for gift boxes etc.">
                <Input type="number" step="0.05" min={0} value={(v.pieceMtr as number | null | undefined) ?? ""} onChange={(e) => set("pieceMtr", (e.target.value === "" ? null : e.target.value) as unknown as number)} aria-label="Length per piece" />
              </Field>
            )}
            <Field label={isPiece(v.unit) ? "Family price / piece" : "Family price / metre"} ml="കുടുംബ വില" hint="No margin — for you and relatives (Family price on the bill). Empty = none">
              <Input type="number" step="0.01" min={0} value={(v.familyPrice as number | null | undefined) ?? ""} onChange={(e) => set("familyPrice", (e.target.value === "" ? null : e.target.value) as unknown as number)} aria-label="Family price" />
            </Field>
            {showCost && (
              <Field
                label="Opening stock — brought in by"
                ml="ആരുടെ സ്റ്റോക്ക്"
                className="sm:col-span-2"
                hint={
                  v.broughtInBy
                    ? `Counts as ${v.broughtInBy}'s opening stock & capital: ${rupees(Number(row?.openingMtr ?? v.purchaseMtr ?? 0) * Number(row?.openingCostPerMtr ?? v.costPerMtr ?? 0))}${row?.openingMtr != null ? " (first entry — stock added later is a business purchase)" : ""}${Number(v.costPerMtr || 0) ? "" : " — enter Cost / metre to value it"}`
                    : "Bought with business money — not opening stock"
                }
              >
                <div className="flex flex-wrap gap-1.5">
                  {[null, ...lists.partner.filter((p) => p !== "Business Account")].map((p) => (
                    <button
                      key={p ?? "business"}
                      type="button"
                      onClick={() => set("broughtInBy", p)}
                      className={cn(
                        "h-9 rounded-md border px-3 text-sm",
                        (v.broughtInBy ?? null) === p ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent",
                      )}
                    >
                      {p ?? "Business purchase"}
                    </button>
                  ))}
                </div>
              </Field>
            )}
            <DescriptionField
              brand={v.brand}
              scope={descScope}
              onScope={setDescScope}
              text={descText}
              onText={setDescText}
              count={qualities.counts[qualityKey(v.brand)] ?? 0}
              newQuality={!!v.id && !!row && qualityKey(v.brand) !== qualityKey(row.brand) && !qualityText}
            />
            <Field label="Remarks" ml="കുറിപ്പ്" hint="Only for the shop — never shown on the website" className="sm:col-span-2">
              <Textarea value={v.remarks ?? ""} onChange={(e) => set("remarks", e.target.value)} rows={2} />
            </Field>
            {row && (
              <div className="grid grid-cols-3 gap-2 rounded-xl border bg-muted/30 p-3 text-center text-sm sm:col-span-2">
                <div>
                  <div className="text-xs text-muted-foreground">Sold</div>
                  <div className="font-semibold">{qty(row.soldMtr, row.unit)}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Balance</div>
                  <div className="font-semibold">{qty(row.balanceMtr, row.unit)}</div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Since</div>
                  <div className="font-semibold">{fmtDate(row.purchaseDate) || "—"}</div>
                </div>
              </div>
            )}
            {v.id && (
              <Label className="sm:col-span-2">
                <Switch checked={v.active ?? true} onCheckedChange={(c) => set("active", c)} /> Active (shows in sales)
              </Label>
            )}
          </div>
          <SheetFooter className="flex-row border-t">
            {v.id && showCost && (
              <Button
                type="button"
                variant="ghost"
                className="mr-auto text-destructive"
                onClick={async () => {
                  if (!confirm("Delete this fabric? If it has sales it will be marked inactive instead.")) return;
                  const r = await deleteFabric(v.id!);
                  if (!r.ok) return void toast.error(r.error);
                  toast.success(r.data === "deleted" ? "Deleted" : "Marked inactive (it has sales)");
                  onSaved();
                  onClose();
                }}
              >
                <Trash2 /> Delete
              </Button>
            )}
            <Button type="button" variant="outline" onClick={onClose} className="ml-auto">
              Cancel
            </Button>
            <Button type="submit" size="lg" disabled={pending || busy}>
              {(pending || busy) && <Loader2 className="animate-spin" />} {busy ? "Uploading…" : "Save"}
            </Button>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

/** Puts the ticked fabrics in one collection, or takes them out of theirs. Only the collection changes. */
function CollectionDialog({ fabrics, collections, onClose, onSaved }: { fabrics: FabricRow[]; collections: string[]; onClose: () => void; onSaved: () => void }) {
  const now = [...new Set(fabrics.map((f) => f.collection ?? ""))];
  const [name, setName] = React.useState(now.length === 1 ? now[0] : "");
  const [pending, start] = React.useTransition();
  const save = (value: string | null) =>
    start(async () => {
      const r = await setCollection(
        fabrics.map((f) => f.id),
        value,
      );
      if (!r.ok) return void toast.error(r.error);
      toast.success(r.data.collection ? `${r.data.changed} fabrics are now in ${r.data.collection}` : `${r.data.changed} fabrics taken out of their collection`);
      onSaved();
    });
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            Collection for {fabrics.length} {fabrics.length === 1 ? "fabric" : "fabrics"} <span className="ml">കളക്ഷൻ</span>
          </DialogTitle>
          <DialogDescription>Stock, prices and bills do not change.</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) save(name);
          }}
        >
          <p className="max-h-24 overflow-auto text-xs text-muted-foreground" data-testid="collection-codes">
            {fabrics.map((f) => `${f.code}${f.collection ? ` (now ${f.collection})` : ""}`).join(", ")}
          </p>
          <Input list="fabric-collections" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="Choose or type a new name" aria-label="Collection name" autoFocus />
          <datalist id="fabric-collections">
            {collections.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <DialogFooter>
            {fabrics.some((f) => f.collection) && (
              <Button type="button" variant="ghost" className="mr-auto text-destructive" disabled={pending} onClick={() => save(null)}>
                Take out of collection
              </Button>
            )}
            <Button type="button" variant="outline" disabled={pending} onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit" disabled={pending || !name.trim()}>
              {pending && <Loader2 className="animate-spin" />} Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** "Which one looks like the cloth?" — the photo's colour next to the likely shades, for people who don't know colour names. */
function ShadeChoices({ hex, shade, pattern, onPick }: { hex: string | null; shade: string | null; pattern: string | null; onPick: (shade: string, family: string) => void }) {
  const list = hex ? shadesOfHex(hex, 4) : [];
  if (!list.length) return null;
  return (
    <div className="grid gap-2 rounded-lg border border-gold/50 bg-gold/10 p-3 text-xs sm:col-span-2" data-testid="shade-choices">
      <p className="flex items-center gap-2.5">
        <span className="size-9 shrink-0 rounded-md border" style={{ background: hex! }} />
        <span>
          <span className="block font-medium">{pattern ? "Main colour in the photo" : "Colour in the photo"} — tap the name that fits the cloth</span>
          <span className="ml block">ഫോട്ടോയിലെ നിറം ഇതാണ്. തുണിയോട് ചേരുന്ന പേരിൽ തൊടുക. ആദ്യത്തേതാണ് ഏറ്റവും സാധ്യത.</span>
        </span>
      </p>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {list.map((s) => {
          // "Brown check", "Brown stripe" — as the automatic name does
          const name = pattern && /^(check|stripe|print)$/i.test(pattern) ? `${s.shade} ${pattern.toLowerCase()}` : s.shade;
          const on = (shade ?? "").trim().toLowerCase() === name.toLowerCase();
          return (
            <button key={s.shade} type="button" aria-pressed={on} onClick={() => onPick(name, s.family)} className={cn("flex min-w-0 items-center gap-2 rounded-lg border bg-card p-1.5 text-left hover:border-primary/50", on && "ring-2 ring-primary")}>
              <span className="size-8 shrink-0 rounded-md border" style={{ background: s.hex }} />
              <span className="min-w-0 leading-tight">
                <span className="block font-medium">{name}</span>
                <span className="ml block">{s.ml}</span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

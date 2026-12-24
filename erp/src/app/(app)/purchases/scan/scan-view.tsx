"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { AlertTriangle, Camera, CheckCircle2, ImageIcon, Layers, ListPlus, FileText, ImagePlus, Loader2, Maximize2, ZoomIn, ZoomOut, Plus, RefreshCw, ScanBarcode, ScanText, Split, Tag, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field } from "@/components/app/field";
import { SearchSelect } from "@/components/app/search-select";
import { BarcodeScanner } from "@/components/app/barcode-scanner";
import { barcodeOwner, findDuplicateBill, saveScannedBill, scanBill, updateScannedBill, type DuplicateBill, type ScannedBillEdit } from "@/lib/actions/bill-scan";
import { PhotoPicker, type PhotoItem } from "@/components/forms/photo-picker";
import type { FabricAnalysis } from "@/lib/fabric-analysis";
import type { ScannedBill } from "@/lib/bill-scan";
import { BILL_TOLERANCE, billDifferences, detectAmountsIncludeGst } from "@/lib/bill-check";
import { parseUnit, qty as qtyText, type StockUnit } from "@/lib/units";
import { parseShades, shadeQuantities } from "@/lib/shade-list";
import { aboveMrp } from "@/lib/mrp";
import { colourName } from "@/lib/colour-name";
import { cn, fmtDate, num, rupees, today } from "@/lib/utils";

type Supplier = { id: number; name: string; gstNo: string | null; place: string | null };
type Fab = { id: number; code: string; brand: string; shade: string | null; unit: string; barcode: string | null; balance: number; saleRate: number };
type Part = { key: string; qty: string; mode: "existing" | "new"; fabricId: number | null; brand: string; composition: string; shade: string; saleRate: string; /** new piece item: metres in one piece */ pieceMtr?: string; barcode: string; barcodeNote: string | null; barcodeBad: boolean };
type Line = { key: string; lineNo: number; name: string; qty: string; unit: StockUnit; rate: string; amount: string; mrp: string; parts: Part[]; /** billed but not received */ short: string };
type Form = {
  supplierId: number | null;
  supplierName: string;
  supplierGstin: string;
  supplierPhone: string;
  billNo: string;
  date: string;
  lines: Line[];
  discount: string;
  freight: string;
  gst: string;
  roundOff: string;
  total: string;
  paid: string;
  paidMode: string;
};

const uid = () => crypto.randomUUID();
const n = (s: string) => (s.trim() === "" ? 0 : Number(s));
/** A line going into one item: that item takes the line's quantity (its own box is hidden). Split lines: each part's. */
const partQty = (l: { qty: string; short: string; parts: unknown[] }, p: { qty: string }) => (l.parts.length === 1 ? got(l) : n(p.qty));
/** What came in: the bill quantity less what was short (not received). */
const got = (l: { qty: string; short: string }) => Math.round((n(l.qty) - n(l.short)) * 100) / 100;
const blank = (v: number | null | undefined) => (v == null ? "" : String(v));

function newPart(line: { name: string; unit: StockUnit }, qty: string): Part {
  return { key: uid(), qty, mode: "existing", fabricId: null, brand: line.name, composition: "", shade: "", saleRate: "", barcode: "", barcodeNote: null, barcodeBad: false };
}

/** The AI's draft → the form. Blank stays blank (never filled in by guessing). */
function formFrom(b: ScannedBill | null, suppliers: Supplier[], modes: string[]): { form: Form; unclear: Set<string> } {
  const unclear = new Set(b?.unclear ?? []);
  const match =
    (b?.supplierGstin && suppliers.find((s) => (s.gstNo ?? "").toUpperCase().replace(/\s/g, "") === b.supplierGstin)) ||
    (b?.supplierName && suppliers.find((s) => s.name.trim().toLowerCase() === b.supplierName!.trim().toLowerCase())) ||
    null;
  const lines: Line[] = (b?.items.length ? b.items : [{ name: null, qty: null, unit: null, rate: null, amount: null, mrp: null }]).map((it, i) => {
    const known = it.unit === "metre" || it.unit === "piece";
    const unit: StockUnit = known ? (it.unit as StockUnit) : parseUnit(it.unit);
    if (b && it.unit && !known && unit === "metre" && !/^(m|mtr|mtrs|meter|meters|metre|metres)$/i.test(it.unit.trim())) unclear.add(`items[${i}].unit`);
    const line = { key: uid(), lineNo: i + 1, name: it.name ?? "", qty: blank(it.qty), unit, rate: blank(it.rate), amount: blank(it.amount), mrp: blank(it.mrp), parts: [] as Part[], short: "" };
    line.parts = [newPart({ name: line.name, unit }, line.qty)];
    return line;
  });
  return {
    form: {
      supplierId: match ? match.id : null,
      supplierName: match ? "" : (b?.supplierName ?? ""),
      supplierGstin: b?.supplierGstin ?? "",
      supplierPhone: b?.supplierPhone ?? "",
      billNo: b?.billNo ?? "",
      date: b?.billDate ?? (b ? "" : today()),
      lines,
      discount: blank(b?.discount),
      freight: blank(b?.freight),
      gst: blank(b?.gst),
      roundOff: blank(b?.roundOff),
      total: blank(b?.total),
      paid: "",
      paidMode: modes[0] ?? "Cash",
    },
    unclear,
  };
}

/** A saved scanned bill → the form (Edit bill). Every part points at the item its stock went into. */
function formFromEdit(e: ScannedBillEdit, modes: string[]): Form {
  const s = (v: number) => (v ? String(v) : "");
  return {
    supplierId: e.supplierId,
    supplierName: "",
    supplierGstin: "",
    supplierPhone: "",
    billNo: e.billNo ?? "",
    date: e.date,
    lines: e.lines.map((l, i) => {
      // the bill quantity = what came in + what was short
      const qty = Math.round((l.parts.reduce((a, p) => a + p.qty, 0) + (l.short ?? 0)) * 100) / 100;
      return {
        key: uid(),
        lineNo: i + 1,
        name: l.name,
        qty: String(qty),
        unit: l.unit,
        rate: String(l.rate),
        amount: String(Math.round(qty * l.rate * 100) / 100),
        mrp: l.mrp ? String(l.mrp) : "",
        parts: l.parts.map((p) => ({ ...newPart({ name: l.name, unit: l.unit }, String(p.qty)), fabricId: p.fabricId })),
        short: l.short ? String(l.short) : "",
      };
    }),
    discount: s(e.discount),
    freight: s(e.freight),
    gst: s(e.gst),
    roundOff: s(e.roundOff),
    total: String(e.total),
    paid: s(e.paid),
    paidMode: modes.includes(e.paidMode) ? e.paidMode : (modes[0] ?? "Cash"),
  };
}

/** Photo → JPEG at most 2000 px on the long side (bills stay readable, uploads stay small). */
async function shrink(file: File): Promise<Blob> {
  const img = await createImageBitmap(file).catch(() => null);
  if (!img) return file;
  const scale = Math.min(1, 2000 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale);
  c.height = Math.round(img.height * scale);
  c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
  return await new Promise<Blob>((res) => c.toBlob((b) => res(b ?? file), "image/jpeg", 0.85));
}

async function upload(file: File): Promise<string> {
  const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  const body = pdf ? file : await shrink(file);
  if (body.size > 4 * 1024 * 1024) throw new Error(`${file.name}: larger than 4 MB`);
  const r = await fetch(`/api/bill-files?ext=${pdf ? "pdf" : "jpg"}`, { method: "POST", body });
  if (!r.ok) throw new Error(`${file.name}: ${await r.text()}`);
  return ((await r.json()) as { path: string }).path;
}

export function ScanBillView({
  suppliers,
  fabrics,
  compositions,
  modes,
  month,
  edit,
}: {
  suppliers: Supplier[];
  fabrics: Fab[];
  compositions: string[];
  modes: string[];
  month: { usd: number; scans: number };
  /** Edit bill: a saved scanned bill opened again */
  edit?: ScannedBillEdit;
}) {
  const router = useRouter();
  const [files, setFiles] = React.useState<string[]>(edit?.files ?? []);
  const [uploading, setUploading] = React.useState(false);
  const [reading, setReading] = React.useState(false);
  const [scanId, setScanId] = React.useState<number | null>(null);
  const [notes, setNotes] = React.useState<string | null>(null);
  const [cost, setCost] = React.useState<{ scan: number; month: number } | null>(null);
  const [form, setForm] = React.useState<Form | null>(() => (edit ? formFromEdit(edit, modes) : null));
  /** photos of each item part, taken while checking the bill (key = part key) */
  const [photos, setPhotos] = React.useState<Record<string, PhotoItem[]>>({});
  const [photoOpen, setPhotoOpen] = React.useState<Record<string, boolean>>({});
  /** "All shades at once" panel per bill line: the typed list, and composition / sale rate for all of them */
  const [bulk, setBulk] = React.useState<Record<string, { text: string; composition: string; saleRate: string }>>({});
  /** "New pieces": take N pieces off one item of the line, each its own new item (1 pc) — then a photo on each */
  const [pieces, setPieces] = React.useState<Record<string, { count: string; brand: string; composition: string; saleRate: string; pieceMtr: string; from: string }>>({});
  const photosOf = (k: string) => photos[k] ?? [];
  /** what each item's photo / scan measured (pattern size from the scale card or scanner DPI, colours) */
  const [measures, setMeasures] = React.useState<Record<string, { pattern: "Check" | "Stripe" | null; patternMm: number | null; dominantHex: string | null; secondaryHexes: string[] }>>({});
  const measureFrom = (k: string) => (_photoKey: string, a: FabricAnalysis | null) => {
    if (!a) return;
    const mm = (a.card || a.scanDpi) && a.pattern?.mm ? a.pattern.mm : null;
    const m = {
      pattern: mm && a.pattern && a.pattern.strength >= 0.6 ? (a.pattern.axis === "both" ? ("Check" as const) : ("Stripe" as const)) : null,
      patternMm: mm,
      dominantHex: a.colours[0]?.hex ?? null,
      secondaryHexes: a.colours.slice(1, 3).map((c) => c.hex),
    };
    // a measured photo wins over one without a size; otherwise the first photo counts
    setMeasures((cur) => (cur[k]?.patternMm && !m.patternMm ? cur : { ...cur, [k]: m }));
    // a new item with no colour typed yet: its colour (and Check / Stripe) from the photo — change it if it is wrong
    const title = (t: string) => t.replace(/\b\w/g, (c) => c.toUpperCase());
    setForm((f) =>
      f
        ? {
            ...f,
            lines: f.lines.map((l) => ({
              ...l,
              parts: l.parts.map((x) =>
                x.key !== k || x.mode !== "new" || x.shade.trim()
                  ? x
                  : {
                      ...x,
                      shade: m.dominantHex ? title(colourName(m.dominantHex)) : x.shade,
                      brand: m.pattern && !/\b(check|stripe|print|plain)\b/i.test(x.brand) ? `${x.brand.trim()} ${m.pattern}` : x.brand,
                    },
              ),
            })),
          }
        : f,
    );
  };
  const setPhotosOf = (k: string): React.Dispatch<React.SetStateAction<PhotoItem[]>> => (a) => setPhotos((m) => ({ ...m, [k]: typeof a === "function" ? a(m[k] ?? []) : a }));
  const photosBusy = Object.values(photos).some((l) => l.some((p) => p.status === "processing" || p.status === "uploading"));
  const photosFailed = Object.values(photos).some((l) => l.some((p) => p.status === "error"));
  const [unclear, setUnclear] = React.useState<Set<string>>(new Set());
  const [confirmDiff, setConfirmDiff] = React.useState(false);
  /** line amounts already include GST (found on the bill, or ticked) */
  const [inclGst, setInclGst] = React.useState<{ on: boolean; auto: boolean }>({ on: false, auto: false });
  /** composition for "make every line without an item a new item" */
  const [allNewComp, setAllNewComp] = React.useState("");
  const [dup, setDup] = React.useState<DuplicateBill | null>(null);
  const [addToExisting, setAddToExisting] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [saved, setSaved] = React.useState<{ purchaseId: number; newFabricIds: number[]; fabricIds: number[]; added: boolean; noBarcode: number[] } | null>(null);
  const [camera, setCamera] = React.useState<{ line: string; part: string } | null>(null);
  const cameraInput = React.useRef<HTMLInputElement>(null);
  const fileInput = React.useRef<HTMLInputElement>(null);

  const replaceInput = React.useRef<HTMLInputElement>(null);
  const addPageInput = React.useRef<HTMLInputElement>(null);

  /** replace: the new file(s) take the place of the old ones (e.g. the original invoice instead of a quotation) */
  const addFiles = async (list: FileList | null, replace = false) => {
    if (!list?.length) return;
    setUploading(true);
    try {
      const paths: string[] = [];
      for (const f of Array.from(list)) paths.push(await upload(f));
      setFiles((x) => (replace ? paths : [...x, ...paths]).slice(0, 8));
      if (form) toast.success(replace ? "Bill replaced — press Save to keep it" : "Page added — press Save to keep it");
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setUploading(false);
    }
  };

  const read = async () => {
    setReading(true);
    const r = await scanBill(files);
    setReading(false);
    if (!r.ok) {
      toast.error(r.error, { duration: 8000 });
      return;
    }
    const f = formFrom(r.data.bill, suppliers, modes);
    setForm(f.form);
    const found = detectAmountsIncludeGst(f.form.lines.map((l) => ({ lineNo: l.lineNo, qty: n(l.qty), rate: n(l.rate), amount: n(l.amount) })));
    setInclGst({ on: found, auto: found });
    setUnclear(f.unclear);
    setScanId(r.data.scanId);
    setNotes(r.data.bill.notes);
    setCost({ scan: r.data.costUsd, month: r.data.monthUsd });
  };
  const byHand = () => {
    const f = formFrom(null, suppliers, modes);
    setForm(f.form);
    setUnclear(new Set());
  };

  const set = (p: Partial<Form>) => setForm((f) => (f ? { ...f, ...p } : f));
  const setLine = (key: string, p: Partial<Line>) =>
    setForm((f) =>
      f
        ? {
            ...f,
            lines: f.lines.map((l) => {
              if (l.key !== key) return l;
              const next = { ...l, ...p };
              // one part only: it follows the line's quantity
              if ("qty" in p && next.parts.length === 1) next.parts = [{ ...next.parts[0], qty: next.qty }];
              if ("name" in p && next.parts.length === 1 && next.parts[0].mode === "new") next.parts = [{ ...next.parts[0], brand: next.name }];
              return next;
            }),
          }
        : f,
    );
  const setPart = (lineKey: string, partKey: string, p: Partial<Part>) =>
    setForm((f) => (f ? { ...f, lines: f.lines.map((l) => (l.key !== lineKey ? l : { ...l, parts: l.parts.map((x) => (x.key === partKey ? { ...x, ...p } : x)) })) } : f));
  const clearUnclear = (k: string) => setUnclear((u) => (u.has(k) ? new Set([...u].filter((x) => x !== k)) : u));
  /** amber: the AI was not sure, or left it blank */
  const flag = (k: string, v: string) => (unclear.has(k) || (v.trim() === "" && form !== null) ? "border-warning bg-warning/10 ring-1 ring-warning" : "");

  // Figures check (same rule as the server)
  /**
   * Cost per metre / piece with the tax in (and the bill discount taken off), for setting the sale rate:
   * each line's share of what the bill really costs, before freight (transport is added by hand).
   */
  const costIncl = React.useMemo(() => {
    if (!form) return null;
    const amt = (l: (typeof form.lines)[number]) => (n(l.amount) > 0 ? n(l.amount) : n(l.qty) * n(l.rate));
    const items = form.lines.reduce((s, l) => s + amt(l), 0);
    if (!(items > 0)) return null;
    const factor = (items - n(form.discount) + (inclGst.on ? 0 : n(form.gst))) / items;
    const pct = !inclGst.on && items - n(form.discount) > 0 ? (n(form.gst) / (items - n(form.discount))) * 100 : null;
    return { pct, of: (l: (typeof form.lines)[number]) => (n(l.qty) > 0 ? Math.round((amt(l) / n(l.qty)) * factor * 100) / 100 : null) };
  }, [form, inclGst.on]);

  const check = React.useMemo(() => {
    if (!form) return null;
    return billDifferences({
      lines: form.lines.map((l) => ({ lineNo: l.lineNo, qty: n(l.qty), rate: n(l.rate), amount: n(l.amount) })),
      discount: n(form.discount),
      freight: n(form.freight),
      gst: n(form.gst),
      roundOff: n(form.roundOff),
      total: n(form.total),
      amountsIncludeGst: inclGst.on,
    });
  }, [form, inclGst.on]);
  React.useEffect(() => setConfirmDiff(false), [check?.totalDiff, check?.lineErrors.join(",")]);

  // Duplicate check while reviewing (the server checks again on Save)
  const dupKey = form ? `${form.supplierId}|${form.billNo}|${form.date}|${form.total}` : "";
  React.useEffect(() => {
    if (!form?.supplierId) return void (setDup(null), setAddToExisting(false));
    const t = setTimeout(async () => {
      const r = await findDuplicateBill({ supplierId: form.supplierId, billNo: form.billNo || null, date: form.date || null, total: form.total ? n(form.total) : null }, edit?.purchaseId);
      if (r.ok) {
        setDup(r.data);
        if (!r.data) setAddToExisting(false);
      }
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dupKey]);

  const checkBarcode = async (lineKey: string, part: Part, code: string) => {
    const c = code.trim();
    if (!c) return setPart(lineKey, part.key, { barcode: "", barcodeNote: null, barcodeBad: false });
    const r = await barcodeOwner(c);
    if (!r.ok) return;
    const owner = r.data;
    if (owner && owner.id !== part.fabricId) setPart(lineKey, part.key, { barcode: c, barcodeBad: true, barcodeNote: `Already used by ${owner.code} · ${owner.name}` });
    else setPart(lineKey, part.key, { barcode: c, barcodeBad: false, barcodeNote: owner ? `This is ${owner.code}` : "New barcode" });
  };

  // What still blocks Save
  const problems: string[] = [];
  if (form) {
    if (!form.supplierId && !form.supplierName.trim()) problems.push("Choose the supplier");
    if (!form.date) problems.push("Enter the bill date");
    if (!form.total.trim()) problems.push("Enter the bill total");
    form.lines.forEach((l) => {
      if (!l.name.trim() || !(n(l.qty) > 0)) problems.push(`Line ${l.lineNo}: name and quantity`);
      if (l.unit === "piece" && !Number.isInteger(n(l.qty))) problems.push(`Line ${l.lineNo}: pieces are whole numbers`);
      if (n(l.short) < 0 || (n(l.short) > 0 && n(l.short) >= n(l.qty))) problems.push(`Line ${l.lineNo}: short must be less than the bill quantity`);
      if (l.unit === "piece" && !Number.isInteger(n(l.short))) problems.push(`Line ${l.lineNo}: short pieces are whole numbers`);
      const split = l.parts.reduce((s, p) => s + partQty(l, p), 0);
      if (Math.abs(split - got(l)) > 0.001) problems.push(`Line ${l.lineNo}: split adds up to ${num(split)}, received ${num(got(l))}${n(l.short) ? ` (bill ${l.qty} − short ${l.short})` : ""}`);
      l.parts.forEach((p, i) => {
        if (p.mode === "existing" && !p.fabricId) problems.push(`Line ${l.lineNo}${l.parts.length > 1 ? `.${i + 1}` : ""}: choose the item, or New item`);
        if (p.mode === "new" && (!p.brand.trim() || !p.composition)) problems.push(`Line ${l.lineNo}${l.parts.length > 1 ? `.${i + 1}` : ""}: new item needs a name and composition`);
        if (p.barcodeBad) problems.push(`Line ${l.lineNo}: barcode already used`);
      });
    });
    if (check && !check.ok && !confirmDiff) problems.push("Figures do not agree — fix them or confirm the difference");
    if (photosBusy) problems.push("Wait for the item photos to finish uploading");
    if (photosFailed) problems.push("An item photo failed — retry or remove it");
    if (edit && dup) problems.push("Another purchase is already this bill");
    if (!edit && dup && dup.stockAdded) problems.push("This bill's stock was already added");
    if (!edit && dup && !dup.stockAdded && !addToExisting) problems.push("This bill is already in Purchases");
  }

  const save = async () => {
    if (!form || problems.length) return;
    setSaving(true);
    const r = await (edit ? (x: Parameters<typeof saveScannedBill>[0]) => updateScannedBill(edit.purchaseId, x) : saveScannedBill)({
      scanId,
      files,
      supplierId: form.supplierId,
      supplierName: form.supplierId ? null : form.supplierName.trim(),
      supplierGstin: form.supplierGstin || null,
      supplierPhone: form.supplierPhone || null,
      billNo: form.billNo.trim() || null,
      date: form.date,
      lines: form.lines.map((l) => ({ lineNo: l.lineNo, name: l.name.trim(), qty: n(l.qty), unit: l.unit, rate: n(l.rate), amount: n(l.amount), mrp: n(l.mrp) > 0 ? n(l.mrp) : null, short: n(l.short) })),
      targets: form.lines.flatMap((l) =>
        l.parts.map((p) => ({
          lineNo: l.lineNo,
          qty: partQty(l, p),
          fabricId: p.mode === "existing" ? p.fabricId : null,
          newItem: p.mode === "new" ? { brand: p.brand.trim(), composition: p.composition, shade: p.shade.trim() || null, saleRate: n(p.saleRate), pieceMtr: l.unit === "piece" && n(p.pieceMtr ?? "") > 0 ? n(p.pieceMtr ?? "") : null } : null,
          barcode: p.barcode.trim() || null,
          measure: measures[p.key] ?? null,
          photos: photosOf(p.key)
            .filter((x) => x.status === "done" && x.url && x.thumb)
            .map((x) => ({ url: x.url!, thumb: x.thumb!, original: x.original ?? null })),
        })),
      ),
      discount: n(form.discount),
      freight: n(form.freight),
      gst: n(form.gst),
      roundOff: n(form.roundOff),
      total: n(form.total),
      differenceConfirmed: confirmDiff,
      amountsIncludeGst: inclGst.on,
      paid: addToExisting ? 0 : n(form.paid),
      paidMode: form.paidMode,
      addToPurchaseId: addToExisting && dup ? dup.id : null,
    });
    setSaving(false);
    if (!r.ok) return void toast.error(r.error, { duration: 9000 });
    const parts = form.lines.flatMap((l) => l.parts);
    const noBarcode = r.data.fabricIds.filter((_, i) => !parts[i]?.barcode.trim());
    setSaved({ ...r.data, noBarcode });
    toast.success(edit ? "Bill corrected" : r.data.added ? "Stock added to the existing purchase" : "Purchase and stock saved");
    router.refresh();
  };

  /* ───── Saved ───── */
  if (saved)
    return (
      <div className="mx-auto grid max-w-xl gap-4 rounded-xl border bg-card p-6 text-center" data-testid="scan-saved">
        <CheckCircle2 className="mx-auto size-10 text-success" />
        <p className="text-lg font-semibold">{edit ? "Bill corrected" : saved.added ? "Stock added to the existing purchase" : "Purchase and stock saved"}</p>
        <p className="ml text-sm text-muted-foreground">{edit ? "ബിൽ തിരുത്തി — സ്റ്റോക്കും മാറി" : saved.added ? "സ്റ്റോക്ക് ചേർത്തു" : "ബില്ലും സ്റ്റോക്കും സേവ് ചെയ്തു"}</p>
        <p className="text-sm">
          {saved.fabricIds.length} item(s) into stock{saved.newFabricIds.length ? ` · ${saved.newFabricIds.length} new` : ""}
        </p>
        {saved.noBarcode.length > 0 && (
          <Button asChild variant="gold">
            <a href={`/print/labels?ids=${[...new Set(saved.noBarcode)].join(",")}`} target="_blank" rel="noreferrer">
              <Tag /> Print SUXUS labels ({new Set(saved.noBarcode).size}) · ലേബൽ പ്രിന്റ്
            </a>
          </Button>
        )}
        <div className="flex flex-wrap justify-center gap-2">
          <Button asChild variant="outline">
            <Link href="/purchases">Purchases</Link>
          </Button>
          {edit ? (
            <Button onClick={() => window.location.reload()}>Open the bill again</Button>
          ) : (
            <Button onClick={() => window.location.reload()}>
              <ScanText /> Scan another bill
            </Button>
          )}
        </div>
      </div>
    );

  /* ───── Step 1: add the bill ───── */
  if (!form)
    return (
      <div className="mx-auto grid max-w-2xl gap-4">
        <div className="grid gap-3 rounded-xl border bg-card p-5">
          <p className="font-medium">
            1. Add the bill <span className="ml text-sm text-muted-foreground">ബില്ലിന്റെ ഫോട്ടോ / PDF</span>
          </p>
          <p className="text-sm text-muted-foreground">All pages of one bill. Flat, in good light, every corner in the photo.</p>
          <div className="grid gap-2 sm:grid-cols-2">
            <Button type="button" variant="gold" className="h-12" onClick={() => cameraInput.current?.click()} disabled={uploading}>
              <Camera /> Take photo · ഫോട്ടോ എടുക്കുക
            </Button>
            <Button type="button" variant="outline" className="h-12" onClick={() => fileInput.current?.click()} disabled={uploading}>
              <ImagePlus /> Photos or PDF · ഗാലറി
            </Button>
          </div>
          <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => (addFiles(e.target.files), (e.target.value = ""))} />
          <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp,image/heic,application/pdf" multiple className="sr-only" aria-label="Bill photos or PDF" onChange={(e) => (addFiles(e.target.files), (e.target.value = ""))} />
          {uploading && (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" /> Uploading…
            </p>
          )}
          {files.length > 0 && (
            <div className="flex flex-wrap gap-2" data-testid="bill-files">
              {files.map((p) => (
                <div key={p} className="relative size-24 overflow-hidden rounded-lg border bg-muted">
                  {p.endsWith(".pdf") ? (
                    <div className="grid size-full place-items-center text-xs">
                      <FileText className="size-8 text-muted-foreground" />
                      PDF
                    </div>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={`/api/bill-files?path=${p}`} alt="Bill page" className="size-full object-cover" />
                  )}
                  <button type="button" aria-label="Remove" className="absolute top-1 right-1 rounded-full bg-black/60 p-0.5 text-white" onClick={() => setFiles((x) => x.filter((y) => y !== p))}>
                    <X className="size-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
        <div className="grid gap-3 rounded-xl border bg-card p-5">
          <p className="font-medium">
            2. Read it <span className="ml text-sm text-muted-foreground">വായിക്കുക</span>
          </p>
          <Button className="h-12" onClick={read} disabled={!files.length || reading || uploading}>
            {reading ? <Loader2 className="animate-spin" /> : <ScanText />} {reading ? "Reading the bill… (up to a minute)" : "Read the bill · ബിൽ വായിക്കുക"}
          </Button>
          <Button variant="ghost" onClick={byHand} disabled={reading}>
            Enter by hand instead · കൈകൊണ്ട് എഴുതുക
          </Button>
          <p className="text-xs text-muted-foreground">
            Nothing is saved until you press Save on the next screen. Bill reading this month: {month.scans} bill(s) · about {rupees(Math.round(month.usd * 88 * 100) / 100, true)} (kept apart from the try-on budget).
          </p>
        </div>
      </div>
    );

  /* ───── Step 2: review beside the bill ───── */
  const supplierOptions = suppliers.map((s) => ({ value: String(s.id), label: s.name, sub: [s.place, s.gstNo].filter(Boolean).join(" · "), keywords: [s.gstNo ?? ""] }));
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
      {/* The bill — always beside the form (on a phone: on top, can be folded away) */}
      <details open className="h-fit rounded-xl border bg-card lg:sticky lg:top-20" data-testid="bill-viewer">
        <summary className="cursor-pointer px-4 py-3 text-sm font-medium">
          The bill · ബിൽ ({files.length || "no"} file{files.length === 1 ? "" : "s"})
        </summary>
        <div className="flex flex-wrap items-center gap-2 border-t px-3 py-2" data-testid="bill-file-tools">
          <Button type="button" size="sm" variant="outline" onClick={() => replaceInput.current?.click()} disabled={uploading}>
            <RefreshCw /> {files.length ? "Replace bill" : "Add bill"} · {files.length ? "ബിൽ മാറ്റുക" : "ബിൽ ചേർക്കുക"}
          </Button>
          {files.length > 0 && files.length < 8 && (
            <Button type="button" size="sm" variant="ghost" onClick={() => addPageInput.current?.click()} disabled={uploading}>
              <ImagePlus /> Add page
            </Button>
          )}
          {uploading && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
          <input
            ref={replaceInput}
            type="file"
            accept="image/jpeg,image/png,image/webp,image/heic,application/pdf"
            multiple
            className="sr-only"
            aria-label="Replace the bill"
            onChange={(e) => {
              const list = e.target.files;
              if (list?.length && (!files.length || window.confirm("Put this file in place of the bill shown now? (e.g. the original invoice instead of the quotation)"))) void addFiles(list, true);
              e.target.value = "";
            }}
          />
          <input ref={addPageInput} type="file" accept="image/jpeg,image/png,image/webp,image/heic,application/pdf" multiple className="sr-only" aria-label="Add a bill page" onChange={(e) => (addFiles(e.target.files), (e.target.value = ""))} />
        </div>
        <div className="grid max-h-[75vh] gap-2 overflow-auto p-2">
          {files.length === 0 && <p className="p-4 text-sm text-muted-foreground">No photo — entered by hand.</p>}
          {files.map((p) => (
            <div key={p} className="relative">
              <BillPage path={p} />
              {files.length > 1 && (
                <button type="button" aria-label="Remove this page" title="Remove this page" className="absolute top-1 left-1 rounded-full bg-black/60 p-1 text-white" onClick={() => setFiles((x) => x.filter((y) => y !== p))}>
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>
      </details>

      <div className="grid content-start gap-4">
        {(notes || unclear.size > 0) && (
          <div className="flex items-start gap-2 rounded-lg border border-warning bg-warning/10 p-3 text-sm" data-testid="unclear-note">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
            <div>
              {unclear.size > 0 && <p>Check the highlighted boxes — the bill was not clear there, so they were left for you. ഹൈലൈറ്റ് ചെയ്ത കള്ളികൾ ബില്ലുമായി ഒത്തുനോക്കുക.</p>}
              {notes && <p className="text-muted-foreground">{notes}</p>}
            </div>
          </div>
        )}

        {dup && edit && (
          <div className="rounded-lg border border-destructive bg-destructive/10 p-3 text-sm" data-testid="duplicate">
            <AlertTriangle className="mr-1 inline size-4" /> Another purchase is already this bill — {dup.reason} ({fmtDate(dup.date)}, {rupees(dup.total, true)}).
          </div>
        )}
        {dup && !edit && (
          <div className={cn("grid gap-2 rounded-lg border p-3 text-sm", dup.stockAdded ? "border-destructive bg-destructive/10" : "border-warning bg-warning/10")} data-testid="duplicate">
            <p className="font-medium">
              <AlertTriangle className="mr-1 inline size-4" /> This bill is already in Purchases — {dup.reason} ({fmtDate(dup.date)}, {rupees(dup.total, true)}). ഈ ബിൽ മുമ്പ് ചേർത്തിട്ടുണ്ട്.
            </p>
            {dup.stockAdded ? (
              <p>Its stock was already added. It cannot be added again.</p>
            ) : (
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={addToExisting} onChange={(e) => setAddToExisting(e.target.checked)} />
                Add stock to the existing purchase (no new purchase) · സ്റ്റോക്ക് മാത്രം ചേർക്കുക
              </label>
            )}
          </div>
        )}

        <section className="grid gap-3 rounded-xl border bg-card p-4 sm:grid-cols-2">
          <Field label="Supplier" ml="സപ്ലയർ" className="sm:col-span-2">
            <SearchSelect
              options={supplierOptions}
              value={form.supplierId ? String(form.supplierId) : null}
              onChange={(v) => (set({ supplierId: v ? Number(v) : null }), clearUnclear("supplier_name"))}
              allowClear
              placeholder={form.supplierName ? `New supplier: ${form.supplierName}` : "Choose the supplier…"}
              className={cn(!form.supplierId && flag("supplier_name", form.supplierName))}
            />
          </Field>
          {!form.supplierId && (
            <>
              <Field label="New supplier name" ml="പുതിയ സപ്ലയർ">
                <Input value={form.supplierName} onChange={(e) => (set({ supplierName: e.target.value }), clearUnclear("supplier_name"))} className={flag("supplier_name", form.supplierName)} />
              </Field>
              <Field label="GSTIN">
                <Input value={form.supplierGstin} onChange={(e) => set({ supplierGstin: e.target.value.toUpperCase() })} />
              </Field>
            </>
          )}
          <Field label="Bill no." ml="ബിൽ നമ്പർ">
            <Input value={form.billNo} onChange={(e) => (set({ billNo: e.target.value }), clearUnclear("bill_no"))} className={flag("bill_no", form.billNo)} aria-label="Bill no." />
          </Field>
          <Field label="Bill date" ml="തീയതി">
            <Input type="date" value={form.date} onChange={(e) => (set({ date: e.target.value }), clearUnclear("bill_date"))} className={flag("bill_date", form.date)} aria-label="Bill date" />
          </Field>
        </section>

        <section className="grid gap-3">
          <p className="font-medium">
            Items · സാധനങ്ങൾ <span className="text-sm font-normal text-muted-foreground">({form.lines.length})</span>
          </p>
          {(() => {
            // parts still waiting for an item: one tap makes them all new items (name = the bill line, sale rate = its MRP)
            const open = form.lines.flatMap((l) => l.parts.filter((p) => p.mode === "existing" && !p.fabricId).map((p) => ({ l, p })));
            if (open.length < 2) return null;
            return (
              <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/40 bg-card p-3 text-sm" data-testid="all-new">
                <span className="font-medium">
                  {open.length} lines without an item · ഐറ്റം തിരഞ്ഞെടുക്കാത്തവ
                </span>
                <select value={allNewComp} onChange={(e) => setAllNewComp(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm" aria-label="Composition for all new items">
                  <option value="">Composition…</option>
                  {compositions.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
                <Button
                  type="button"
                  size="sm"
                  disabled={!allNewComp}
                  onClick={() => {
                    set({
                      lines: form.lines.map((l) => ({
                        ...l,
                        parts: l.parts.map((p) =>
                          p.mode === "existing" && !p.fabricId ? { ...p, mode: "new" as const, brand: p.brand || l.name, composition: allNewComp, saleRate: p.saleRate || (n(l.mrp) > 0 ? l.mrp : "") } : p,
                        ),
                      })),
                    });
                    toast.success(`${open.length} lines are new items — check the sale rates`);
                  }}
                >
                  <Plus /> Make them all new items
                </Button>
                <span className="w-full text-xs text-muted-foreground">Name = the bill line, sale rate = its MRP (change any of them). Lines that are already in stock: choose those first.</span>
              </div>
            );
          })()}
          {form.lines.map((l, li) => {
            const lineBad = check?.lineErrors.includes(l.lineNo);
            const split = l.parts.reduce((s, p) => s + partQty(l, p), 0);
            const splitBad = Math.abs(split - got(l)) > 0.001;
            const k = (f: string) => `items[${li}].${f}`;
            return (
              <div key={l.key} className={cn("grid gap-3 rounded-xl border bg-card p-4", lineBad && "border-destructive")} data-testid={`line-${l.lineNo}`}>
                <div className="flex items-start gap-2">
                  <span className="mt-2 text-xs font-medium text-muted-foreground">{l.lineNo}.</span>
                  <Input value={l.name} onChange={(e) => (setLine(l.key, { name: e.target.value }), clearUnclear(k("name")))} placeholder="Item as on the bill" className={cn("font-medium", flag(k("name"), l.name))} aria-label={`Line ${l.lineNo} name`} />
                  {form.lines.length > 1 && (
                    <Button variant="ghost" size="icon-sm" aria-label={`Remove line ${l.lineNo}`} onClick={() => set({ lines: form.lines.filter((x) => x.key !== l.key).map((x, i) => ({ ...x, lineNo: i + 1 })) })}>
                      <Trash2 className="text-muted-foreground" />
                    </Button>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
                  <Field label={l.unit === "piece" ? "Qty (pcs)" : "Qty (m)"}>
                    <Input type="number" inputMode="decimal" min={0} step="any" value={l.qty} onChange={(e) => (setLine(l.key, { qty: e.target.value }), clearUnclear(k("qty")))} className={cn(flag(k("qty"), l.qty), lineBad && "border-destructive")} aria-label={`Line ${l.lineNo} qty`} />
                  </Field>
                  <Field label="Unit">
                    <select value={l.unit} onChange={(e) => (setLine(l.key, { unit: e.target.value as StockUnit }), clearUnclear(k("unit")))} className={cn("h-9 rounded-md border bg-background px-2 text-sm", flag(k("unit"), "x"))} aria-label={`Line ${l.lineNo} unit`}>
                      <option value="metre">Metre · മീ.</option>
                      <option value="piece">Piece · എണ്ണം</option>
                    </select>
                  </Field>
                  <Field label="Rate">
                    <Input type="number" inputMode="decimal" min={0} step="any" value={l.rate} onChange={(e) => (setLine(l.key, { rate: e.target.value }), clearUnclear(k("rate")))} className={cn(flag(k("rate"), l.rate), lineBad && "border-destructive")} aria-label={`Line ${l.lineNo} rate`} />
                  </Field>
                  <Field label="Amount">
                    <Input type="number" inputMode="decimal" min={0} step="any" value={l.amount} onChange={(e) => (setLine(l.key, { amount: e.target.value }), clearUnclear(k("amount")))} className={cn(flag(k("amount"), l.amount), lineBad && "border-destructive")} aria-label={`Line ${l.lineNo} amount`} />
                  </Field>
                  <Field label="MRP" hint={l.mrp ? "Supplier's MRP" : "Empty = automatic"}>
                    <Input type="number" inputMode="decimal" min={0} step="any" value={l.mrp} onChange={(e) => setLine(l.key, { mrp: e.target.value })} aria-label={`Line ${l.lineNo} MRP`} />
                  </Field>
                  <Field label="Short (not received)" hint="കിട്ടാത്തത്">
                    <Input type="number" inputMode="decimal" min={0} step={l.unit === "piece" ? 1 : "any"} value={l.short} onChange={(e) => setLine(l.key, { short: e.target.value })} placeholder="0" aria-label={`Line ${l.lineNo} short`} />
                  </Field>
                </div>
                {n(l.short) > 0 && n(l.short) < n(l.qty) && (
                  <p className="rounded-md border border-warning/50 bg-warning/10 px-2 py-1.5 text-xs" data-testid={`line-${l.lineNo}-short`}>
                    Received <b>{num(got(l))}</b> of {l.qty} — stock gets {num(got(l))}.{" "}
                    {costIncl?.of(l) != null && (
                      <>
                        {form.supplierId || form.supplierName ? "The supplier" : "Supplier"} owes back <b>{rupees(Math.round(costIncl.of(l)! * n(l.short) * 100) / 100, true)}</b> (with GST) — saved as a Short credit, lowers what we owe.
                      </>
                    )}
                    <span className="ml block">കിട്ടാത്തതിന്റെ പൈസ സപ്ലയർ തരാനുള്ളതായി കുറയും.</span>
                  </p>
                )}
                {costIncl?.of(l) != null && (
                  <p className="text-xs text-muted-foreground" data-testid={`line-${l.lineNo}-cost-incl`}>
                    Cost incl. GST{costIncl.pct != null ? ` (${Math.round(costIncl.pct * 10) / 10}%)` : ""}
                    {n(form.discount) > 0 ? ", after discount" : ""}: <b className="text-foreground">{rupees(costIncl.of(l)!, true)}</b>
                    {l.unit === "piece" ? " / pc" : " / m"} · add transport and margin for the sale rate · നികുതി ചേർന്ന വില
                  </p>
                )}
                {lineBad && (
                  <p className="text-xs font-medium text-destructive" data-testid={`line-${l.lineNo}-mismatch`}>
                    {l.qty || 0} × {l.rate || 0} = {num(Math.round(n(l.qty) * n(l.rate) * 100) / 100)}
                    {inclGst.on ? " (+ GST 5 / 12 / 18 %)" : ""}, not {l.amount || 0} · തുക ഒത്തുവരുന്നില്ല
                  </p>
                )}

                {/* Where it goes in stock — one part, or split into shades / designs */}
                <div className="grid gap-2 rounded-lg bg-muted/40 p-3">
                  <p className="text-xs font-medium text-muted-foreground">Goes into stock · സ്റ്റോക്കിലേക്ക്</p>
                  {l.parts.map((p, pi) => {
                    const sameUnit = fabrics.filter((f) => (f.unit === "piece" ? "piece" : "metre") === l.unit);
                    return (
                      <div key={p.key} className="grid gap-2 rounded-md border bg-card p-2" data-testid={`line-${l.lineNo}-part-${pi + 1}`}>
                        <div className="flex flex-wrap items-center gap-2">
                          {l.parts.length > 1 && (
                            <Input type="number" inputMode="decimal" min={0} step="any" value={p.qty} onChange={(e) => setPart(l.key, p.key, { qty: e.target.value })} className="h-8 w-24" aria-label={`Line ${l.lineNo} part ${pi + 1} qty`} />
                          )}
                          <div className="flex gap-1" role="radiogroup" aria-label="Existing or new item">
                            <Button type="button" size="sm" variant={p.mode === "existing" ? "default" : "outline"} onClick={() => setPart(l.key, p.key, { mode: "existing" })}>
                              Existing item
                            </Button>
                            <Button type="button" size="sm" variant={p.mode === "new" ? "default" : "outline"} onClick={() => setPart(l.key, p.key, { mode: "new", fabricId: null, brand: p.brand || l.name })}>
                              <Plus /> New item
                            </Button>
                          </div>
                          {l.parts.length > 1 && (
                            <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove this part" onClick={() => setLine(l.key, { parts: l.parts.filter((x) => x.key !== p.key) })}>
                              <X />
                            </Button>
                          )}
                        </div>
                        {p.mode === "existing" ? (
                          <SearchSelect
                            options={sameUnit.map((f) => ({ value: String(f.id), label: `${f.code} — ${f.brand}${f.shade ? ` · ${f.shade}` : ""}`, sub: `${qtyText(f.balance, f.unit)} in stock`, keywords: [f.code, f.barcode ?? ""] }))}
                            value={p.fabricId ? String(p.fabricId) : null}
                            onChange={(v) => setPart(l.key, p.key, { fabricId: v ? Number(v) : null })}
                            placeholder={`Choose the ${l.unit === "piece" ? "item" : "fabric"}…`}
                            allowClear
                          />
                        ) : (
                          <div className="grid gap-2 sm:grid-cols-2">
                            <Input value={p.brand} onChange={(e) => setPart(l.key, p.key, { brand: e.target.value })} placeholder="Name / quality" aria-label={`Line ${l.lineNo} part ${pi + 1} new item name`} />
                            <select value={p.composition} onChange={(e) => setPart(l.key, p.key, { composition: e.target.value })} className={cn("h-9 rounded-md border bg-background px-2 text-sm", !p.composition && "border-warning")} aria-label={`Line ${l.lineNo} part ${pi + 1} composition`}>
                              <option value="">Composition…</option>
                              {compositions.map((c) => (
                                <option key={c}>{c}</option>
                              ))}
                            </select>
                            <Input value={p.shade} onChange={(e) => setPart(l.key, p.key, { shade: e.target.value })} placeholder="Shade / design · കളർ" aria-label={`Line ${l.lineNo} part ${pi + 1} shade`} />
                            <Input type="number" inputMode="decimal" min={0} value={p.saleRate} onChange={(e) => setPart(l.key, p.key, { saleRate: e.target.value })} placeholder={`Sale rate ₹ ${l.unit === "piece" ? "/ pc" : "/ m"}`} aria-label={`Line ${l.lineNo} part ${pi + 1} sale rate`} className={cn(aboveMrp(n(p.saleRate), n(l.mrp) || null) && "border-warning")} />
                            {l.unit === "piece" && (
                              <Input type="number" inputMode="decimal" min={0} step="0.1" value={p.pieceMtr ?? ""} onChange={(e) => setPart(l.key, p.key, { pieceMtr: e.target.value })} placeholder="Length per piece (m)" aria-label={`Line ${l.lineNo} part ${pi + 1} length per piece`} />
                            )}
                            {aboveMrp(n(p.saleRate), n(l.mrp) || null) && (
                              <p className="text-xs font-medium text-warning sm:col-span-2" data-testid={`line-${l.lineNo}-part-${pi + 1}-above-mrp`}>
                                Sale rate ₹{p.saleRate} is above the MRP ₹{l.mrp} · വില MRP-യേക്കാൾ കൂടുതൽ
                              </p>
                            )}
                          </div>
                        )}
                        {/* Barcode: USB scanner types here and presses Enter; or the phone camera */}
                        <div className="flex items-center gap-2">
                          <Input
                            value={p.barcode}
                            onChange={(e) => setPart(l.key, p.key, { barcode: e.target.value, barcodeNote: null, barcodeBad: false })}
                            onBlur={(e) => checkBarcode(l.key, p, e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                checkBarcode(l.key, p, (e.target as HTMLInputElement).value);
                              }
                            }}
                            placeholder="Scan barcode (or leave empty)"
                            className={cn("h-8", p.barcodeBad && "border-destructive")}
                            aria-label={`Line ${l.lineNo} part ${pi + 1} barcode`}
                          />
                          <Button type="button" variant="outline" size="icon-sm" aria-label="Scan with camera" onClick={() => setCamera({ line: l.key, part: p.key })}>
                            <ScanBarcode />
                          </Button>
                        </div>
                        <p className={cn("text-xs", p.barcodeBad ? "font-medium text-destructive" : "text-muted-foreground")}>
                          {p.barcodeNote ?? (p.barcode ? "" : "No barcode — the SUXUS code will be on its label (print after saving)")}
                        </p>
                        {/* Photos of the item itself — go onto the item (up to 4 in all) */}
                        {photoOpen[p.key] || photosOf(p.key).length ? (
                          <>
                            <PhotoPicker value={photosOf(p.key)} onChange={setPhotosOf(p.key)} onAnalysis={measureFrom(p.key)} disabled={saving} hint="Photo of this item · ഐറ്റത്തിന്റെ ഫോട്ടോ (added to the item, 4 at most)" />
                            {measures[p.key]?.patternMm ? (
                              <p className="text-xs text-success" data-testid={`measure-${p.key}`}>
                                Measured: {measures[p.key]!.pattern ?? "pattern"} {measures[p.key]!.patternMm} mm — saved to the item · അളവ് എടുത്തു
                              </p>
                            ) : null}
                          </>
                        ) : (
                          <Button type="button" variant="ghost" size="sm" className="w-fit" onClick={() => setPhotoOpen((o) => ({ ...o, [p.key]: true }))} aria-label={`Line ${l.lineNo} part ${pi + 1} photo`}>
                            <ImageIcon /> Add photo · ഫോട്ടോ
                          </Button>
                        )}
                      </div>
                    );
                  })}
                  {bulk[l.key] &&
                    (() => {
                      const b = bulk[l.key];
                      const list = parseShades(b.text);
                      const qtys = shadeQuantities(list, got(l), l.unit === "piece");
                      const sum = Math.round(qtys.reduce((a, x) => a + x, 0) * 100) / 100;
                      const off = list.length > 0 && Math.abs(sum - got(l)) > 0.001;
                      const u = l.unit === "piece" ? "pcs" : "m";
                      const apply = () => {
                        if (!list.length) return void toast.error("Type the shades, e.g. Sky blue 20, Grey 25");
                        if (!b.composition) return void toast.error("Choose the composition for these shades");
                        if (l.parts.some((x) => x.fabricId || (x.mode === "new" && x.shade.trim())) && !window.confirm("Replace the items already chosen for this line with these shades?")) return;
                        setLine(l.key, {
                          parts: list.map((x, i) => ({ ...newPart(l, String(qtys[i] ?? "")), mode: "new" as const, brand: l.name, shade: x.shade, composition: b.composition, saleRate: b.saleRate })),
                        });
                        setBulk((m) => {
                          const next = { ...m };
                          delete next[l.key];
                          return next;
                        });
                        toast.success(`${list.length} shades added — check each one`);
                      };
                      return (
                        <div className="grid gap-2 rounded-md border border-primary/40 bg-card p-3" data-testid={`line-${l.lineNo}-bulk`}>
                          <p className="text-sm font-medium">
                            All shades at once · നിറങ്ങൾ ഒന്നിച്ച് <span className="text-xs font-normal text-muted-foreground">— each becomes a new item at the bill rate</span>
                          </p>
                          <textarea
                            value={b.text}
                            onChange={(e) => setBulk((m) => ({ ...m, [l.key]: { ...b, text: e.target.value } }))}
                            rows={3}
                            placeholder={`Sky blue 20, Grey 25, White 15\n(colour and ${u}; leave out the numbers to share ${got(l) || "the line"} ${u} equally)`}
                            className="w-full rounded-md border bg-background px-2 py-1.5 text-sm"
                            aria-label={`Line ${l.lineNo} shades`}
                          />
                          <div className="grid gap-2 sm:grid-cols-2">
                            <select value={b.composition} onChange={(e) => setBulk((m) => ({ ...m, [l.key]: { ...b, composition: e.target.value } }))} className={cn("h-9 rounded-md border bg-background px-2 text-sm", !b.composition && "border-warning")} aria-label={`Line ${l.lineNo} shades composition`}>
                              <option value="">Composition…</option>
                              {compositions.map((c) => (
                                <option key={c}>{c}</option>
                              ))}
                            </select>
                            <Input type="number" inputMode="decimal" min={0} value={b.saleRate} onChange={(e) => setBulk((m) => ({ ...m, [l.key]: { ...b, saleRate: e.target.value } }))} placeholder={`Sale rate ₹ ${l.unit === "piece" ? "/ pc" : "/ m"} (all shades)`} aria-label={`Line ${l.lineNo} shades sale rate`} />
                          </div>
                          {list.length > 0 && (
                            <ul className="grid gap-0.5 text-xs" data-testid={`line-${l.lineNo}-bulk-preview`}>
                              {list.map((x, i) => (
                                <li key={i} className={cn(!(qtys[i] > 0) && "text-destructive")}>
                                  {x.shade} — {qtys[i] > 0 ? `${num(qtys[i])} ${u}` : "no quantity"}
                                </li>
                              ))}
                              <li className={cn("font-medium", off ? "text-destructive" : "text-success")}>
                                {list.length} shades · {num(sum)} of {num(got(l))} {u}
                                {n(l.short) > 0 ? ` received (bill ${l.qty} − short ${l.short})` : ""}
                                {off ? " — does not match" : " ✓"}
                              </li>
                            </ul>
                          )}
                          <div className="flex justify-end gap-2">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setBulk((m) => {
                                  const next = { ...m };
                                  delete next[l.key];
                                  return next;
                                })
                              }
                            >
                              Cancel
                            </Button>
                            <Button type="button" size="sm" onClick={apply} disabled={!list.length}>
                              Add {list.length || ""} shades
                            </Button>
                          </div>
                        </div>
                      );
                    })()}
                  {pieces[l.key] &&
                    (() => {
                      const pc = pieces[l.key];
                      const set = (v: Partial<typeof pc>) => setPieces((m) => ({ ...m, [l.key]: { ...pc, ...v } }));
                      const label = (x: Part) => {
                        const f = x.fabricId ? fabrics.find((y) => y.id === x.fabricId) : null;
                        return `${f ? `${f.code} — ${f.brand}${f.shade ? ` · ${f.shade}` : ""}` : x.brand || "new item"} · ${x.qty || 0} pcs`;
                      };
                      const src = l.parts.find((x) => x.key === pc.from) ?? null;
                      const count = Math.floor(n(pc.count));
                      const left = src ? Math.round(n(src.qty)) - count : 0;
                      const apply = () => {
                        if (!src) return void toast.error("Choose which item the pieces come from");
                        if (!(count > 0)) return void toast.error("How many new items?");
                        if (left < 0) return void toast.error(`${label(src)} has only ${src.qty} pcs`);
                        if (!pc.brand.trim()) return void toast.error("Type the name / quality");
                        if (!pc.composition) return void toast.error("Choose the composition");
                        if (left === 0 && !window.confirm(`All ${count} pcs of ${label(src)} become new items — remove it from this bill?`)) return;
                        const made = Array.from({ length: count }, () => ({ ...newPart(l, "1"), mode: "new" as const, brand: pc.brand.trim(), composition: pc.composition, saleRate: pc.saleRate, pieceMtr: pc.pieceMtr }));
                        setLine(l.key, { parts: [...l.parts.flatMap((x) => (x.key !== src.key ? [x] : left > 0 ? [{ ...x, qty: String(left) }] : [])), ...made] });
                        setPhotoOpen((o) => ({ ...o, ...Object.fromEntries(made.map((x) => [x.key, true])) }));
                        setPieces((m) => {
                          const next = { ...m };
                          delete next[l.key];
                          return next;
                        });
                        toast.success(`${count} new items added — add a photo to each (colour and Check / Stripe fill in from the photo)`);
                      };
                      return (
                        <div className="grid gap-2 rounded-md border border-primary/40 bg-card p-3" data-testid={`line-${l.lineNo}-pieces`}>
                          <p className="text-sm font-medium">
                            New pieces · പുതിയ പീസുകൾ <span className="text-xs font-normal text-muted-foreground">— each piece becomes its own item (1 pc); then add its photo</span>
                          </p>
                          <div className="grid gap-2 sm:grid-cols-2">
                            <label className="grid gap-1 text-xs sm:col-span-2">
                              Take the pieces from
                              <select value={pc.from} onChange={(e) => set({ from: e.target.value })} className="h-9 rounded-md border bg-background px-2 text-sm" aria-label={`Line ${l.lineNo} pieces from`}>
                                {l.parts.map((x) => (
                                  <option key={x.key} value={x.key}>
                                    {label(x)}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <Input type="number" inputMode="numeric" min={1} step={1} value={pc.count} onChange={(e) => set({ count: e.target.value })} placeholder="How many new items" aria-label={`Line ${l.lineNo} new pieces count`} />
                            <Input value={pc.brand} onChange={(e) => set({ brand: e.target.value })} placeholder="Name / quality" aria-label={`Line ${l.lineNo} new pieces name`} />
                            <select value={pc.composition} onChange={(e) => set({ composition: e.target.value })} className={cn("h-9 rounded-md border bg-background px-2 text-sm", !pc.composition && "border-warning")} aria-label={`Line ${l.lineNo} new pieces composition`}>
                              <option value="">Composition…</option>
                              {compositions.map((c) => (
                                <option key={c}>{c}</option>
                              ))}
                            </select>
                            <Input type="number" inputMode="decimal" min={0} value={pc.saleRate} onChange={(e) => set({ saleRate: e.target.value })} placeholder="Sale rate ₹ / pc" aria-label={`Line ${l.lineNo} new pieces sale rate`} />
                            <Input type="number" inputMode="decimal" min={0} step="0.1" value={pc.pieceMtr} onChange={(e) => set({ pieceMtr: e.target.value })} placeholder="Length per piece (m)" aria-label={`Line ${l.lineNo} new pieces length`} />
                            <p className="self-center text-xs text-muted-foreground">MRP: {l.mrp ? `₹${l.mrp} (from the bill)` : "automatic from the sale rate"}</p>
                          </div>
                          {src && count > 0 && (
                            <p className={cn("text-xs font-medium", left < 0 ? "text-destructive" : "text-success")} data-testid={`line-${l.lineNo}-pieces-preview`}>
                              {left < 0 ? `Only ${src.qty} pcs there` : `${count} new items of 1 pc · ${label(src).replace(/ · [\d.]+ pcs$/, "")} keeps ${left} pcs`}
                            </p>
                          )}
                          <div className="flex justify-end gap-2">
                            <Button
                              type="button"
                              variant="ghost"
                              size="sm"
                              onClick={() =>
                                setPieces((m) => {
                                  const next = { ...m };
                                  delete next[l.key];
                                  return next;
                                })
                              }
                            >
                              Cancel
                            </Button>
                            <Button type="button" size="sm" onClick={apply} disabled={!(count > 0)}>
                              Add {count > 0 ? count : ""} new items
                            </Button>
                          </div>
                        </div>
                      );
                    })()}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1">
                      {l.unit === "piece" && !pieces[l.key] && l.parts.length > 0 && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          data-testid={`line-${l.lineNo}-pieces-open`}
                          onClick={() => {
                            // from the item with the most pieces; name / rate / length as its new items already have
                            const from = [...l.parts].sort((x, y) => n(y.qty) - n(x.qty))[0];
                            const like = [...l.parts].reverse().find((x) => x.mode === "new") ?? null;
                            const base = (like?.brand ?? l.name).replace(/\s+(check|stripe|print|plain)$/i, "");
                            setPieces((m) => ({
                              ...m,
                              [l.key]: { count: "", brand: base, composition: like?.composition ?? (compositions.includes("Cotton") ? "Cotton" : ""), saleRate: like?.saleRate ?? "", pieceMtr: like?.pieceMtr ?? "", from: from.key },
                            }));
                          }}
                        >
                          <Layers /> New pieces · പുതിയ പീസുകൾ
                        </Button>
                      )}
                      <Button type="button" variant="ghost" size="sm" onClick={() => setLine(l.key, { parts: [...l.parts.map((x) => (l.parts.length === 1 ? { ...x, qty: String(got(l)) } : x)), newPart(l, "")] })}>
                        <Split /> Split into shades / designs
                      </Button>
                      {!bulk[l.key] && (
                        <Button type="button" variant="ghost" size="sm" onClick={() => setBulk((m) => ({ ...m, [l.key]: { text: "", composition: "", saleRate: "" } }))} data-testid={`line-${l.lineNo}-bulk-open`}>
                          <ListPlus /> All shades at once · നിറങ്ങൾ ഒന്നിച്ച്
                        </Button>
                      )}
                    </div>
                    {l.parts.length > 1 && (
                      <span className={cn("text-xs", splitBad ? "font-medium text-destructive" : "text-muted-foreground")}>
                        Split {num(split)} of {l.qty || 0} {l.unit === "piece" ? "pcs" : "m"}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              const line = { key: uid(), lineNo: form.lines.length + 1, name: "", qty: "", unit: "metre" as StockUnit, rate: "", amount: "", mrp: "", parts: [] as Part[], short: "" };
              line.parts = [newPart(line, "")];
              set({ lines: [...form.lines, line] });
            }}
          >
            <Plus /> Add a line
          </Button>
        </section>

        <section className="grid gap-3 rounded-xl border bg-card p-4">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            <Field label="Discount" ml="കിഴിവ്">
              <Input type="number" inputMode="decimal" step="any" value={form.discount} onChange={(e) => (set({ discount: e.target.value }), clearUnclear("discount"))} className={cn(unclear.has("discount") && flag("discount", ""))} aria-label="Discount" />
            </Field>
            <Field label="Freight / other" ml="മറ്റു ചാർജ്">
              <Input type="number" inputMode="decimal" step="any" value={form.freight} onChange={(e) => (set({ freight: e.target.value }), clearUnclear("freight"))} className={cn(unclear.has("freight") && flag("freight", ""))} aria-label="Freight" />
            </Field>
            <Field label="GST (total)" ml="ജി.എസ്.ടി">
              <Input type="number" inputMode="decimal" step="any" value={form.gst} onChange={(e) => (set({ gst: e.target.value }), clearUnclear("gst"))} className={cn(unclear.has("gst") && flag("gst", ""))} aria-label="GST" />
            </Field>
            <Field label="Round off" ml="റൗണ്ട് ഓഫ്">
              <Input type="number" inputMode="decimal" step="any" value={form.roundOff} onChange={(e) => (set({ roundOff: e.target.value }), clearUnclear("round_off"))} className={cn(unclear.has("round_off") && flag("round_off", ""))} aria-label="Round off" />
            </Field>
            <Field label="Bill total" ml="ആകെ">
              <Input type="number" inputMode="decimal" step="any" value={form.total} onChange={(e) => (set({ total: e.target.value }), clearUnclear("total"))} className={cn("font-semibold", flag("total", form.total), check && Math.abs(check.totalDiff) > BILL_TOLERANCE && "border-destructive")} aria-label="Bill total" />
            </Field>
          </div>
          {check && (
            <div className={cn("grid gap-1 rounded-lg p-3 text-sm", check.ok ? "bg-success/10" : "bg-destructive/10")} data-testid="figures-check">
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={inclGst.on} onChange={(e) => setInclGst({ on: e.target.checked, auto: false })} data-testid="amounts-include-gst" />
                Line amounts include GST · തുകയിൽ GST ചേർന്നിട്ടുണ്ട്
                {inclGst.auto && inclGst.on ? <span className="text-muted-foreground">(found on this bill)</span> : null}
              </label>
              <p>
                Items {rupees(check.items, true)} − discount + freight {inclGst.on ? "(GST already in the items)" : "+ GST"} ± round off = <b>{rupees(check.sum, true)}</b>
              </p>
              {check.ok ? (
                <p className="font-medium text-success">Matches the bill total ✓ · ഒത്തുവരുന്നു</p>
              ) : (
                <>
                  <p className="font-medium text-destructive">
                    {check.lineErrors.length ? `Line ${check.lineErrors.join(", ")}: qty × rate ≠ amount. ` : ""}
                    {Math.abs(check.totalDiff) > BILL_TOLERANCE ? `Bill total is ${rupees(n(form.total), true)} — difference ${rupees(check.totalDiff, true)}.` : ""} · കണക്ക് ഒത്തുവരുന്നില്ല
                  </p>
                  <label className="flex items-center gap-2">
                    <input type="checkbox" checked={confirmDiff} onChange={(e) => setConfirmDiff(e.target.checked)} data-testid="confirm-difference" />I checked the bill — save with this difference
                  </label>
                </>
              )}
            </div>
          )}
          {!addToExisting && (
            <div className="grid grid-cols-2 gap-2">
              <Field label="Paid now" ml="ഇപ്പോൾ കൊടുത്തത്" hint="0 = on credit (pay later from Suppliers)">
                <Input type="number" inputMode="decimal" min={0} value={form.paid} onChange={(e) => set({ paid: e.target.value })} placeholder="0" />
              </Field>
              <Field label="Paid by">
                <select value={form.paidMode} onChange={(e) => set({ paidMode: e.target.value })} className="h-9 rounded-md border bg-background px-2 text-sm">
                  {modes.map((m) => (
                    <option key={m}>{m}</option>
                  ))}
                </select>
              </Field>
            </div>
          )}
        </section>

        <div className="sticky bottom-0 z-10 grid gap-2 rounded-xl border bg-card/95 p-3 backdrop-blur">
          {problems.length > 0 && (
            <ul className="list-disc pl-5 text-xs text-destructive" data-testid="problems">
              {problems.slice(0, 4).map((p) => (
                <li key={p}>{p}</li>
              ))}
              {problems.length > 4 && <li>…and {problems.length - 4} more</li>}
            </ul>
          )}
          <div className="flex items-center gap-2">
            {cost && <span className="text-xs text-muted-foreground">Read for about {rupees(Math.round(cost.scan * 88 * 100) / 100, true)}</span>}
            <Button className="ml-auto h-11" onClick={save} disabled={saving || problems.length > 0}>
              {saving && <Loader2 className="animate-spin" />} {edit ? "Save changes" : addToExisting ? "Save — add stock only" : "Save purchase and stock"} · സേവ്
            </Button>
          </div>
        </div>
      </div>

      <BarcodeScanner
        open={!!camera}
        onClose={() => setCamera(null)}
        title="Scan the item's barcode"
        onResult={(code) => {
          if (!camera || !form) return;
          const line = form.lines.find((x) => x.key === camera.line);
          const part = line?.parts.find((x) => x.key === camera.part);
          if (line && part) checkBarcode(line.key, part, code);
          setCamera(null);
        }}
      />
    </div>
  );
}

/**
 * One bill page (photo or PDF) with its own zoom: − / + (the PDF opens again at that zoom, the photo gets wider and
 * scrolls), and "Open big" in a new tab — the narrow column hides the browser's own PDF zoom.
 */
const ZOOMS = [100, 150, 200, 300, 400];
function BillPage({ path }: { path: string }) {
  const [z, setZ] = React.useState(0);
  const src = `/api/bill-files?path=${path}`;
  const pdf = path.endsWith(".pdf");
  return (
    <div className="grid gap-1" data-testid="bill-page">
      <div className="flex items-center gap-1">
        <Button type="button" variant="outline" size="icon-sm" onClick={() => setZ((x) => Math.max(0, x - 1))} disabled={z === 0} aria-label="Zoom out">
          <ZoomOut />
        </Button>
        <span className="w-12 text-center text-xs tabular-nums" data-testid="bill-zoom">
          {ZOOMS[z]}%
        </span>
        <Button type="button" variant="outline" size="icon-sm" onClick={() => setZ((x) => Math.min(ZOOMS.length - 1, x + 1))} disabled={z === ZOOMS.length - 1} aria-label="Zoom in">
          <ZoomIn />
        </Button>
        <Button asChild variant="ghost" size="sm" className="ml-auto">
          <a href={src} target="_blank" rel="noreferrer">
            <Maximize2 /> Open big · വലുതാക്കുക
          </a>
        </Button>
      </div>
      {pdf ? (
        // the PDF viewer reads the zoom from the address when it opens: a new zoom opens it again
        <iframe key={z} src={`${src}#zoom=${z === 0 ? "page-width" : ZOOMS[z]}`} title="Bill PDF" className="h-[70vh] w-full rounded border" />
      ) : (
        <div className="max-h-[70vh] overflow-auto rounded border">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={src} alt="Bill" style={{ width: `${ZOOMS[z]}%`, maxWidth: "none" }} className="block" />
        </div>
      )}
    </div>
  );
}

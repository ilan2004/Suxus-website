"use client";

import * as React from "react";
import { ArrowLeft, ArrowRight, Check, Delete, Loader2, Minus, Plus, X } from "lucide-react";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import { measuringOrder, wholeOf, type GarmentField } from "@/lib/measurements";
import { saveDraft, deleteDraft, type Draft } from "@/lib/actions/drafts";
import { deleteMeasurement, saveMeasurement } from "@/lib/actions/measurements";
import { today } from "@/lib/utils";
import { cleanPocket, hasPocket, pocketWords, type Pocket } from "@/lib/pocket";
import { PocketDrawing, PocketFields } from "@/components/forms/pocket-fields";
import { PantStylePictures } from "@/components/forms/pant-style-pictures";
import { hasPantStyle, pantStyleWords, type PantStyle } from "@/lib/pant-style";

export { KEY_ML, mlOf, enOf } from "@/lib/measurements";
import { mlOf, enOf } from "@/lib/measurements";
const fmt = (n: number | null | undefined) => (n == null ? "" : String(Math.round(n * 100) / 100));

/** How long to wait after the last tap before moving to the next field (time to type a second digit). */
const ADVANCE_MS = 1600;
/** ".5" finishes a number — move on sooner. */
const ADVANCE_HALF_MS = 700;

export type EntryState = {
  draftId?: number;
  customerId: number;
  wearerId: number | null;
  /** Editing an existing record (its id and what it held, for Undo). */
  measurementId?: number | null;
  original?: { date: string; size: string | null; fit: string | null; remarks: string | null; values: Record<string, number | null>; pocket?: Pocket | null; pantStyle?: PantStyle | null } | null;
  garmentType: string;
  size: string | null;
  fit: string | null;
  remarks: string | null;
  values: Record<string, number | null>;
  /** Values the entry started from ("same as last time") — shown as "last time" on each field. */
  previous?: Record<string, number | null> | null;
  /** Pocket choices (shirt): null = not recorded */
  pocket?: Pocket | null;
  /** Pant style (pant): null = not recorded */
  pantStyle?: PantStyle | null;
  step: number;
};

export const fromDraft = (d: Draft): EntryState => ({
  draftId: d.id,
  customerId: d.customerId,
  wearerId: d.wearerId,
  measurementId: d.measurementId,
  garmentType: d.garmentType,
  size: d.size,
  fit: d.fit,
  remarks: d.remarks,
  values: d.values,
  pocket: d.pocket ?? null,
  pantStyle: d.pantStyle ?? null,
  step: d.step,
});

/**
 * Simple-mode entry, full screen: ONE measurement at a time — big Malayalam name, huge number, "4 / 11",
 * a large keypad with ".5", and + / − to nudge by half an inch. Saved as a draft after every field.
 */
export function SimpleEntry({
  initial,
  who,
  order,
  autoAdvance = false,
  pocketOn = false,
  pantStyleOn = false,
  onClose,
  onSaved,
}: {
  /** the database has the pocket field: shirts get a pocket step after the numbers */
  pocketOn?: boolean;
  /** the database has the pant style field: pants get a pictures step after the numbers */
  pantStyleOn?: boolean;
  initial: EntryState;
  /** "Anas · Shirt" — whose and what, shown at the top. */
  who: string;
  order: Record<string, string[]>;
  /** Settings → Measuring order: move on by itself after a pause. Off by default — only Next moves forward. */
  autoAdvance?: boolean;
  onClose: () => void;
  /** After saving: the record id, and how to undo it. */
  onSaved: (r: { id: number; undo: () => Promise<EntryState | null> }) => void;
}) {
  const fields = React.useMemo(() => measuringOrder(initial.garmentType, order), [initial.garmentType, order]);
  const [s, setS] = React.useState<EntryState>(initial);
  // What is being typed in the current field ("" = nothing typed yet → the shown value is the stored one)
  const [typed, setTyped] = React.useState<string | null>(null);
  const [countdown, setCountdown] = React.useState<{ ms: number; at: number } | null>(null);
  const [saving, setSaving] = React.useState(false);
  const [draftError, setDraftError] = React.useState(false);
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftId = React.useRef<number | undefined>(initial.draftId);
  const total = fields.length;
  // Shirt: one picture step for the pocket after the numbers, then the final check
  const withPocket = pocketOn && hasPocket(initial.garmentType);
  // Pant: one picture step for the style after the numbers (the same place as the shirt's pocket)
  const withPant = pantStyleOn && hasPantStyle(initial.garmentType);
  const totalSteps = total + (withPocket || withPant ? 1 : 0);
  const atSummary = s.step >= totalSteps;
  const atPocket = withPocket && s.step === total;
  const atPant = withPant && s.step === total;
  const field = fields[Math.min(s.step, total - 1)];
  const value = s.values[field?.key] ?? null;

  // ── Autosave the draft after every change (debounced) ──
  const persist = React.useCallback(async (st: EntryState) => {
    const r = await saveDraft({
      id: draftId.current,
      customerId: st.customerId,
      wearerId: st.wearerId,
      measurementId: st.measurementId ?? null,
      garmentType: st.garmentType,
      size: st.size,
      fit: st.fit,
      remarks: st.remarks,
      values: st.values,
      ...(withPocket ? { pocket: st.pocket ?? null } : {}),
      ...(withPant ? { pantStyle: st.pantStyle ?? null } : {}),
      step: st.step,
    });
    if (r.ok) {
      draftId.current = r.data.id;
      setDraftError(false);
    } else setDraftError(true);
  }, [withPocket, withPant]);
  const saveTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => void persist(s), 400);
    return () => {
      if (saveTimer.current) clearTimeout(saveTimer.current);
    };
  }, [s, persist]);
  // Phone locked / app switched: save at once
  React.useEffect(() => {
    const flush = () => document.visibilityState === "hidden" && void persist(s);
    document.addEventListener("visibilitychange", flush);
    return () => document.removeEventListener("visibilitychange", flush);
  }, [s, persist]);

  const stopTimer = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    setCountdown(null);
  };
  React.useEffect(() => stopTimer, []);

  const go = (step: number) => {
    stopTimer();
    setTyped(null);
    setS((x) => ({ ...x, step: Math.max(0, Math.min(totalSteps, step)) }));
  };
  const setValue = (v: number | null) => setS((x) => ({ ...x, values: { ...x.values, [field.key]: v } }));
  /** After a change (only when auto-advance is on in Settings): move on by itself, unless another tap comes first. */
  const arm = (ms: number, hasValue: boolean) => {
    stopTimer();
    // Off unless switched on in Settings: a pause to read the tape must never record "1" for "11"
    if (!autoAdvance || !hasValue) return;
    setCountdown({ ms, at: Date.now() });
    timer.current = setTimeout(() => go(s.step + 1), ms);
  };

  const press = (key: string) => {
    navigator.vibrate?.(8);
    // The first key on a field replaces the shown value (like a calculator); later keys add to it
    let t = typed ?? "";
    if (key === "back") t = t.slice(0, -1);
    else if (key === ".") t = t.includes(".") ? t : (t || "0") + ".";
    else if (/^\d$/.test(key)) {
      const [i, d] = t.split(".");
      if (d !== undefined ? d.length >= 2 : i.length >= 3) return; // max 999.99
      t = t === "0" ? key : t + key;
    }
    setTyped(t);
    const n = t === "" || t === "." ? null : Number(t);
    setValue(n);
    arm(ADVANCE_MS, n != null && !t.endsWith("."));
  };
  const half = () => {
    navigator.vibrate?.(8);
    const base = typed != null && typed !== "" ? Math.floor(Number(typed)) : Math.floor(value ?? 0);
    const n = base + 0.5;
    setTyped(String(n));
    setValue(n);
    arm(ADVANCE_HALF_MS, true);
  };
  const nudge = (d: number) => {
    navigator.vibrate?.(8);
    const n = Math.max(0, Math.round(((value ?? 0) + d) * 100) / 100);
    setTyped(String(n));
    setValue(n);
    arm(ADVANCE_MS, true);
  };

  const finish = async () => {
    setSaving(true);
    const values = Object.fromEntries(Object.entries(s.values).filter(([, v]) => v != null)) as Record<string, number>;
    const r = await saveMeasurement({
      id: s.measurementId ?? undefined,
      customerId: s.customerId,
      wearerId: s.wearerId,
      date: s.original?.date ?? today(),
      garmentType: s.garmentType,
      size: s.size,
      fit: s.fit ?? "Regular",
      values,
      remarks: s.remarks,
      ...(withPocket ? { pocket: cleanPocket(s.pocket ?? null) } : {}),
      ...(withPant ? { pantStyle: s.pantStyle ?? null } : {}),
    });
    setSaving(false);
    if (!r.ok) return void toast.error(r.error);
    if (draftId.current) await deleteDraft(draftId.current);
    const saved = { ...s, draftId: undefined };
    onSaved({
      id: r.data.id,
      // Undo: take the save back and return to the final check with every value still there
      undo: async () => {
        const u = saved.measurementId && saved.original
          ? await saveMeasurement({ id: saved.measurementId, customerId: saved.customerId, wearerId: saved.wearerId, garmentType: saved.garmentType, ...saved.original })
          : await deleteMeasurement(r.data.id);
        if (!u.ok) {
          toast.error(u.error);
          return null;
        }
        return { ...saved, step: totalSteps };
      },
    });
  };

  const close = async () => {
    stopTimer();
    await persist(s);
    onClose();
  };

  // Hardware keyboard (or a Bluetooth keypad) works too
  React.useEffect(() => {
    if (atSummary || atPocket || atPant) return;
    const onKey = (e: KeyboardEvent) => {
      if (/^\d$/.test(e.key) || e.key === ".") press(e.key);
      else if (e.key === "Backspace") press("back");
      else if (e.key === "Enter" || e.key === "ArrowRight") go(s.step + 1);
      else if (e.key === "ArrowLeft") go(s.step - 1);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const shown = typed != null ? typed : fmt(value);
  const whole = field && !atSummary ? wholeOf(field, value) : null;
  const last = s.previous?.[field?.key];

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-background" role="dialog" aria-modal="true" aria-label={`Measuring ${who}`}>
      {/* Top: whose, progress, close */}
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <button type="button" onClick={close} aria-label="Close — the entry is kept" className="grid size-14 shrink-0 place-items-center rounded-xl hover:bg-muted">
          <X className="size-7" />
        </button>
        <div className="min-w-0 flex-1">
          <p className="truncate text-lg leading-tight font-semibold">{who}</p>
          <div className="mt-1 flex items-center gap-2">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
              <div className="h-2 rounded-full bg-primary transition-all" style={{ width: `${(Math.min(s.step, totalSteps) / totalSteps) * 100}%` }} />
            </div>
            <span className="shrink-0 text-base font-semibold tabular-nums" aria-label="progress">
              {atSummary ? `${totalSteps} / ${totalSteps}` : `${s.step + 1} / ${totalSteps}`}
            </span>
          </div>
        </div>
      </div>
      {draftError && <p className="bg-warning/15 px-4 py-1 text-center text-sm">Not saved yet — check the internet · ഇന്റർനെറ്റ് നോക്കുക</p>}

      {atSummary ? (
        <Summary
          fields={fields}
          s={s}
          onPick={go}
          saving={saving}
          onSave={finish}
          onBack={() => go(totalSteps - 1)}
          onRemarks={(remarks) => setS((x) => ({ ...x, remarks }))}
          onFit={(fit) => setS((x) => ({ ...x, fit }))}
          pocket={withPocket ? { value: s.pocket ?? null, step: total } : null}
          pantStyle={withPant ? { value: s.pantStyle ?? null, step: total } : null}
        />
      ) : atPant ? (
        <>
          {/* Pant style: pictures, Malayalam first — SUXUS standard already chosen, tap only what is different */}
          <div className="flex-1 overflow-y-auto px-3 py-3" data-testid="pant-style-step">
            <p className="mb-1 text-center font-ml text-4xl leading-tight font-bold">
              പാന്റ് സ്റ്റൈൽ <span className="block font-sans text-lg font-normal text-muted-foreground">Pant style</span>
            </p>
            <p className="mb-3 text-center font-ml text-base text-muted-foreground">മാറ്റം വേണ്ടത് മാത്രം തൊടുക · change only what is different</p>
            <PantStylePictures value={s.pantStyle ?? null} onChange={(pantStyle) => setS((x) => ({ ...x, pantStyle }))} />
          </div>
          <div className="grid grid-cols-[1fr_2fr] gap-2 border-t p-3">
            <button type="button" onClick={() => go(s.step - 1)} className="flex h-16 items-center justify-center gap-2 rounded-2xl border-2 text-lg font-semibold">
              <ArrowLeft className="size-6" /> Back
            </button>
            <button type="button" onClick={() => go(s.step + 1)} className="flex h-16 items-center justify-center gap-2 rounded-2xl bg-primary text-xl font-bold text-primary-foreground" data-testid="pant-style-next">
              Check · നോക്കുക <ArrowRight className="size-6" />
            </button>
          </div>
        </>
      ) : atPocket ? (
        <>
          {/* Pocket: pictures, Malayalam first — one screen */}
          <div className="flex-1 overflow-y-auto px-3 py-3" data-testid="pocket-step">
            <p className="mb-3 text-center font-ml text-4xl leading-tight font-bold">
              പോക്കറ്റ് <span className="block font-sans text-lg font-normal text-muted-foreground">Pocket</span>
            </p>
            <PocketFields value={s.pocket ?? null} onChange={(pocket) => setS((x) => ({ ...x, pocket }))} big />
          </div>
          <div className="grid grid-cols-[1fr_2fr] gap-2 border-t p-3">
            <button type="button" onClick={() => go(s.step - 1)} className="flex h-16 items-center justify-center gap-2 rounded-2xl border-2 text-lg font-semibold">
              <ArrowLeft className="size-6" /> Back
            </button>
            <button type="button" onClick={() => go(s.step + 1)} className="flex h-16 items-center justify-center gap-2 rounded-2xl bg-primary text-xl font-bold text-primary-foreground">
              Check · നോക്കുക <ArrowRight className="size-6" />
            </button>
          </div>
        </>
      ) : (
        <>
          {/* The field: Malayalam big, English small; the number huge */}
          <div className="flex flex-1 flex-col items-center justify-center gap-1 px-4 text-center">
            <p className="font-ml text-4xl leading-tight font-bold sm:text-5xl">{mlOf(field)}</p>
            <p className="text-lg text-muted-foreground">{enOf(field)}</p>
            {field.part && <p className="font-ml text-sm text-muted-foreground">{field.ml}</p>}
            <p className={cn("mt-2 min-h-[1.1em] text-[5.5rem] leading-none font-bold tabular-nums sm:text-[7rem]", shown === "" && "text-muted-foreground/40")} aria-live="polite" data-testid="value">
              {shown === "" ? "—" : shown}
            </p>
            <p className="min-h-6 text-lg text-muted-foreground">
              {whole != null ? `${field.part!.whole} ${whole}` : ""}
              {last != null && last !== value ? `${whole != null ? " · " : ""}last time ${fmt(last)}` : ""}
            </p>
            <div className="h-1.5 w-40 overflow-hidden rounded-full bg-transparent">
              {countdown && <div key={countdown.at} className="h-1.5 rounded-full bg-primary/60" style={{ animation: `shrink ${countdown.ms}ms linear forwards` }} />}
            </div>
          </div>

          {/* Keypad: digits, ".", ".5", backspace — and + / − beside it */}
          <div className="grid grid-cols-[1fr_1fr_1fr_1.1fr] gap-2 px-3 pb-2">
            {["7", "8", "9"].map((k) => (
              <Key key={k} onClick={() => press(k)}>{k}</Key>
            ))}
            <Key onClick={() => nudge(0.5)} tone="nudge" label="Plus half inch">
              <Plus className="size-8" />
              <span className="text-base">0.5</span>
            </Key>
            {["4", "5", "6"].map((k) => (
              <Key key={k} onClick={() => press(k)}>{k}</Key>
            ))}
            <Key onClick={() => nudge(-0.5)} tone="nudge" label="Minus half inch">
              <Minus className="size-8" />
              <span className="text-base">0.5</span>
            </Key>
            {["1", "2", "3"].map((k) => (
              <Key key={k} onClick={() => press(k)}>{k}</Key>
            ))}
            <Key onClick={half} tone="half" label="Point five">
              .5
            </Key>
            <Key onClick={() => press(".")} label="Decimal point">.</Key>
            <Key onClick={() => press("0")}>0</Key>
            <Key onClick={() => press("back")} tone="muted" label="Backspace">
              <Delete className="size-8" />
            </Key>
            <Key onClick={() => (setTyped(""), setValue(null), stopTimer())} tone="muted" label="Clear">
              <span className="text-lg">Clear</span>
            </Key>
          </div>

          {/* Back / Next */}
          <div className="grid grid-cols-[1fr_2fr] gap-2 border-t p-3">
            <button type="button" onClick={() => go(s.step - 1)} disabled={s.step === 0} className="flex h-16 items-center justify-center gap-2 rounded-2xl border-2 text-lg font-semibold disabled:opacity-30">
              <ArrowLeft className="size-6" /> Back
            </button>
            <button type="button" onClick={() => go(s.step + 1)} className="flex h-16 items-center justify-center gap-2 rounded-2xl bg-primary text-xl font-bold text-primary-foreground">
              {s.step === totalSteps - 1 ? "Check · നോക്കുക" : "Next · അടുത്തത്"} <ArrowRight className="size-6" />
            </button>
          </div>
        </>
      )}
      <style>{`@keyframes shrink { from { width: 100% } to { width: 0% } }`}</style>
    </div>
  );
}

function Key({ children, onClick, tone, label }: { children: React.ReactNode; onClick: () => void; tone?: "nudge" | "half" | "muted"; label?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={label ?? String(children)}
      className={cn(
        "flex h-16 min-h-14 items-center justify-center gap-1 rounded-2xl border-2 text-4xl font-semibold tabular-nums select-none active:scale-95 sm:h-[4.5rem]",
        !tone && "bg-card",
        tone === "nudge" && "border-primary/40 bg-primary/10 text-primary",
        tone === "half" && "border-gold bg-gold/25",
        tone === "muted" && "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </button>
  );
}

/** The final check: every value large; tap one to change it; then Save. */
function Summary({
  fields,
  s,
  onPick,
  onSave,
  onBack,
  saving,
  onRemarks,
  onFit,
  pocket,
  pantStyle,
}: {
  /** pant: the style and the step that changes it */
  pantStyle: { value: PantStyle | null; step: number } | null;
  /** shirt: the pocket choices and the step that changes them */
  pocket: { value: Pocket | null; step: number } | null;
  fields: GarmentField[];
  s: EntryState;
  onPick: (step: number) => void;
  onSave: () => void;
  onBack: () => void;
  saving: boolean;
  onRemarks: (r: string | null) => void;
  onFit: (fit: string) => void;
}) {
  const filled = fields.filter((f) => s.values[f.key] != null).length;
  return (
    <>
      <div className="flex-1 overflow-y-auto px-3 py-3">
        <p className="mb-2 text-center font-ml text-2xl font-bold">
          ഒന്ന് നോക്കുക <span className="block font-sans text-base font-normal text-muted-foreground">Check once — tap a number to change it</span>
        </p>
        <div className="grid grid-cols-2 gap-2">
          {fields.map((f, i) => {
            const v = s.values[f.key];
            const whole = wholeOf(f, v);
            return (
              <button key={f.key} type="button" onClick={() => onPick(i)} className={cn("min-h-20 rounded-2xl border-2 bg-card px-3 py-2 text-left", v == null && "border-dashed")}>
                <span className="block font-ml text-lg leading-tight font-semibold">{mlOf(f)}</span>
                <span className="block text-xs text-muted-foreground">{enOf(f)}</span>
                <span className={cn("block text-3xl font-bold tabular-nums", v == null && "text-muted-foreground/50")}>{v == null ? "—" : fmt(v)}</span>
                {whole != null && <span className="block text-sm text-muted-foreground">{f.part!.whole} {whole}</span>}
              </button>
            );
          })}
        </div>
        {pocket && (
          <button type="button" onClick={() => onPick(pocket.step)} className={cn("mt-2 flex min-h-20 w-full items-center gap-3 rounded-2xl border-2 bg-card px-3 py-2 text-left", !pocket.value && "border-dashed")} data-testid="pocket-summary">
            {pocket.value && pocket.value.count !== "none" && pocket.value.shape && <PocketDrawing shape={pocket.value.shape} flap={pocket.value.flap} button={pocket.value.button} count={pocket.value.count} className="h-14 w-auto shrink-0 rounded-lg border" />}
            <span className="min-w-0">
              <span className="block font-ml text-lg leading-tight font-semibold">പോക്കറ്റ്</span>
              <span className="block text-sm text-muted-foreground">{pocket.value ? pocketWords(pocket.value)!.map((l) => l.ml).join(" · ") : "Not recorded · രേഖപ്പെടുത്തിയിട്ടില്ല"}</span>
            </span>
          </button>
        )}
        {pantStyle && (
          <button type="button" onClick={() => onPick(pantStyle.step)} className={cn("mt-2 w-full rounded-2xl border-2 bg-card px-3 py-2 text-left", !pantStyle.value && "border-dashed")} data-testid="pant-style-summary">
            <span className="block font-ml text-lg leading-tight font-semibold">പാന്റ് സ്റ്റൈൽ</span>
            <span className="block font-ml text-sm text-muted-foreground">{pantStyle.value ? pantStyleWords(pantStyle.value)!.map((l) => l.ml).join(" · ") : "Not recorded · രേഖപ്പെടുത്തിയിട്ടില്ല"}</span>
          </button>
        )}
        <div className="mt-3 grid gap-2 rounded-2xl border p-3" data-testid="fit-choice">
          <p className="text-base font-medium">
            Fit <span className="font-ml text-sm text-muted-foreground">ഫിറ്റ് — ഒരാൾക്ക് രണ്ട് അളവുണ്ടെങ്കിൽ ഇത് നോക്കി തിരിച്ചറിയാം</span>
          </p>
          <div className="grid grid-cols-3 gap-2">
            {(
              [
                ["Slim", "ടൈറ്റ്"],
                ["Regular", "സാധാരണ"],
                ["Loose", "ലൂസ്"],
              ] as const
            ).map(([fit, ml]) => (
              <button key={fit} type="button" aria-pressed={(s.fit ?? "Regular") === fit} onClick={() => onFit(fit)} className={cn("min-h-14 rounded-xl border-2 text-base font-semibold", (s.fit ?? "Regular") === fit && "border-primary bg-primary text-primary-foreground")}>
                <span className="block font-ml">{ml}</span>
                <span className="block text-xs font-normal">{fit}</span>
              </button>
            ))}
          </div>
        </div>
        <details className="mt-3 rounded-2xl border p-3">
          <summary className="flex min-h-14 cursor-pointer items-center gap-1 text-base font-medium">
            Note <span className="font-ml text-sm text-muted-foreground">കുറിപ്പ്</span> {s.remarks ? `· ${s.remarks}` : "(optional)"}
          </summary>
          <textarea defaultValue={s.remarks ?? ""} onBlur={(e) => onRemarks(e.target.value || null)} rows={2} className="mt-2 w-full rounded-xl border bg-card p-2 text-base" placeholder="Formal, linen, collar…" />
        </details>
      </div>
      <div className="grid grid-cols-[1fr_2fr] gap-2 border-t p-3">
        <button type="button" onClick={onBack} className="flex h-16 items-center justify-center gap-2 rounded-2xl border-2 text-lg font-semibold">
          <ArrowLeft className="size-6" /> Back
        </button>
        <button type="button" onClick={onSave} disabled={saving || filled === 0} className="flex h-16 items-center justify-center gap-2 rounded-2xl bg-success text-xl font-bold text-white disabled:opacity-50">
          {saving ? <Loader2 className="size-6 animate-spin" /> : <Check className="size-7" />} Save · സേവ്
        </button>
      </div>
    </>
  );
}

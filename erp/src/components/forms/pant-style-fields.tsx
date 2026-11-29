"use client";

import { cn } from "@/lib/utils";
import { BACK_POCKETS, CLOSURES, DEFAULT_PANT_STYLE, FRONT_POCKETS, PLEATS, type PantStyle } from "@/lib/pant-style";

function Row<T extends string | number | boolean>({ title, ml, items, value, onChange, testid }: { title: string; ml: string; items: { v: T; ml: string; en: string }[]; value: T; onChange: (v: T) => void; testid: string }) {
  return (
    <div className="grid gap-1.5" data-testid={testid}>
      <p className="text-xs text-muted-foreground">
        {title} <span className="ml">{ml}</span>
      </p>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={title}>
        {items.map((x) => (
          <button
            key={String(x.v)}
            type="button"
            role="radio"
            aria-checked={value === x.v}
            data-value={String(x.v)}
            onClick={() => onChange(x.v)}
            className={cn("min-h-9 rounded-full border px-3 text-sm", value === x.v ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent")}
          >
            {x.en} <span className="ml text-xs opacity-80">{x.ml}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/** Pant style on a pant record: back pockets (+ button), front pocket, closure, belt loops, pleats. Empty = SUXUS standard. */
export function PantStyleFields({ value, onChange }: { value: PantStyle | null; onChange: (s: PantStyle) => void }) {
  // An older record saved before pant style existed: nothing is guessed — it stays empty until someone records it
  if (!value)
    return (
      <div className="flex flex-wrap items-center gap-3 text-sm" data-testid="pant-style-empty">
        <span className="text-muted-foreground">
          Not recorded for this record <span className="ml">രേഖപ്പെടുത്തിയിട്ടില്ല</span>
        </span>
        <button type="button" onClick={() => onChange({ ...DEFAULT_PANT_STYLE })} className="min-h-9 rounded-full border bg-card px-3 hover:bg-accent" data-testid="pant-style-record">
          Record style (starts from SUXUS standard)
        </button>
      </div>
    );
  const s = value;
  const set = (p: Partial<PantStyle>) => onChange({ ...s, ...p, ...(p.backPockets === 0 ? { backPocketButton: false } : {}) });
  return (
    <div className="grid gap-3" data-testid="pant-style-fields">
      <Row title="Back pockets" ml="പിൻ പോക്കറ്റ്" items={BACK_POCKETS} value={s.backPockets} onChange={(backPockets) => set({ backPockets })} testid="ps-back" />
      {s.backPockets > 0 && (
        <Row
          title="Back pocket button"
          ml="പിൻ പോക്കറ്റിൽ ബട്ടൺ"
          items={[
            { v: false, ml: "ഇല്ല", en: "No button" },
            { v: true, ml: "ഉണ്ട്", en: "With button" },
          ]}
          value={s.backPocketButton}
          onChange={(backPocketButton) => set({ backPocketButton })}
          testid="ps-backbutton"
        />
      )}
      <Row title="Front pocket" ml="മുൻ പോക്കറ്റ്" items={FRONT_POCKETS} value={s.frontPocket} onChange={(frontPocket) => set({ frontPocket })} testid="ps-front" />
      <Row title="Front closure" ml="അടയ്ക്കുന്ന രീതി" items={CLOSURES} value={s.closure} onChange={(closure) => set({ closure })} testid="ps-closure" />
      <Row
        title="Belt loops"
        ml="ബെൽറ്റ് ലൂപ്പ്"
        items={[
          { v: true, ml: "ഉണ്ട്", en: "Yes" },
          { v: false, ml: "ഇല്ല", en: "No" },
        ]}
        value={s.beltLoops}
        onChange={(beltLoops) => set({ beltLoops })}
        testid="ps-belt"
      />
      <Row title="Pleats" ml="പ്ലീറ്റ്" items={PLEATS} value={s.pleats} onChange={(pleats) => set({ pleats })} testid="ps-pleats" />
    </div>
  );
}

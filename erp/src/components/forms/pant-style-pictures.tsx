"use client";

import { Check } from "lucide-react";
import { cn } from "@/lib/utils";
import { DEFAULT_PANT_STYLE, type PantStyle } from "@/lib/pant-style";

/**
 * Simple mode: pant style chosen by pictures — large tiles, Malayalam name first, a clear tick on the chosen one.
 * Starts on the SUXUS standard; only what is different needs a tap.
 */

type Tile<T> = { v: T; ml: string; en: string; img?: string[]; draw?: React.ReactNode };

/** Waistband with or without belt loops. */
function BeltIcon({ loops }: { loops: boolean }) {
  return (
    <svg viewBox="0 0 120 70" className="h-full w-full" aria-hidden="true">
      <path d="M10 18 L110 18 L106 64 L14 64 Z" fill="#1f2a44" />
      <rect x="10" y="10" width="100" height="14" fill="#2c3a5c" stroke="#0e1424" strokeWidth="1.5" />
      <circle cx="60" cy="17" r="3.5" fill="#cfd6e4" />
      {loops && [24, 44, 76, 96].map((x) => <rect key={x} x={x - 3} y="7" width="6" height="22" rx="1.5" fill="#3b4b73" stroke="#0e1424" strokeWidth="1.2" />)}
    </svg>
  );
}
/** Trouser front with 0 / 1 / 2 pleats on each side. */
function PleatIcon({ n }: { n: 0 | 1 | 2 }) {
  const xs = n === 0 ? [] : n === 1 ? [40, 80] : [36, 46, 74, 84];
  return (
    <svg viewBox="0 0 120 70" className="h-full w-full" aria-hidden="true">
      <path d="M14 8 L106 8 L110 68 L64 68 L60 40 L56 68 L10 68 Z" fill="#1f2a44" />
      <rect x="14" y="6" width="92" height="9" fill="#2c3a5c" />
      <path d="M60 15 L60 40" stroke="#0e1424" strokeWidth="1.5" />
      {xs.map((x) => (
        <path key={x} d={`M${x} 15 L${x + (x < 60 ? -2 : 2)} 38`} stroke="#cfd6e4" strokeWidth="2" strokeLinecap="round" />
      ))}
    </svg>
  );
}

function Tiles<T extends string | number | boolean>({ title, en, tiles, value, onChange, testid, cols = 2 }: { title: string; en: string; tiles: Tile<T>[]; value: T; onChange: (v: T) => void; testid: string; cols?: 2 | 3 }) {
  return (
    <section className="grid gap-2" data-testid={testid}>
      <p className="font-ml text-2xl leading-tight font-bold">
        {title} <span className="font-sans text-base font-normal text-muted-foreground">{en}</span>
      </p>
      <div className={cn("grid gap-2", cols === 3 ? "grid-cols-3" : "grid-cols-2")} role="radiogroup" aria-label={en}>
        {tiles.map((t) => {
          const on = value === t.v;
          return (
            <button
              key={String(t.v)}
              type="button"
              role="radio"
              aria-checked={on}
              data-value={String(t.v)}
              onClick={() => onChange(t.v)}
              className={cn("relative grid overflow-hidden rounded-2xl border-4 bg-card text-left", on ? "border-primary" : "border-transparent ring-1 ring-border")}
            >
              <span className={cn("grid aspect-[4/3] bg-muted", t.img && t.img.length > 1 && "grid-cols-2 gap-0.5")}>
                {t.img
                  ? t.img.map((src) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={src} src={src} alt="" className="h-full w-full object-cover" />
                    ))
                  : <span className="p-2 text-[#1f2a44]">{t.draw}</span>}
              </span>
              <span className={cn("px-2 py-2", on && "bg-primary text-primary-foreground")}>
                <span className="block font-ml text-lg leading-tight font-bold">{t.ml}</span>
                <span className="block text-xs opacity-80">{t.en}</span>
              </span>
              {on && (
                <span className="absolute top-2 right-2 grid size-9 place-items-center rounded-full bg-primary text-primary-foreground shadow" aria-hidden="true">
                  <Check className="size-6" strokeWidth={3} />
                </span>
              )}
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function PantStylePictures({ value, onChange }: { value: PantStyle | null; onChange: (s: PantStyle) => void }) {
  const s = value ?? DEFAULT_PANT_STYLE;
  const set = (p: Partial<PantStyle>) => onChange({ ...s, ...p, ...(p.backPockets === 0 ? { backPocketButton: false } : {}) });
  return (
    <div className="grid gap-5" data-testid="pant-style-pictures">
      <Tiles<0 | 1 | 2>
        title="പിൻ പോക്കറ്റ്"
        en="Back pocket"
        testid="sp-back"
        cols={3}
        value={s.backPockets}
        onChange={(backPockets) => set({ backPockets })}
        tiles={[
          { v: 0, ml: "ഇല്ല", en: "None", img: ["/style/pant-back-0.jpg"] },
          { v: 1, ml: "ഒന്ന് (വലത്)", en: "One", img: ["/style/pant-back-1.jpg"] },
          { v: 2, ml: "രണ്ട്", en: "Two", img: ["/style/pant-back-2.jpg"] },
        ]}
      />
      {s.backPockets > 0 && (
        <Tiles<boolean>
          title="പിൻ പോക്കറ്റിൽ ബട്ടൺ"
          en="Button on back pocket"
          testid="sp-backbutton"
          value={s.backPocketButton}
          onChange={(backPocketButton) => set({ backPocketButton })}
          tiles={[
            { v: false, ml: "ബട്ടൺ ഇല്ല", en: "No button", img: ["/style/pant-back-2.jpg"] },
            { v: true, ml: "ബട്ടൺ ഉണ്ട്", en: "With button", img: ["/style/pant-back-1.jpg"] },
          ]}
        />
      )}
      <Tiles<PantStyle["frontPocket"]>
        title="മുൻ പോക്കറ്റ്"
        en="Front pocket"
        testid="sp-front"
        cols={3}
        value={s.frontPocket}
        onChange={(frontPocket) => set({ frontPocket })}
        tiles={[
          { v: "slant", ml: "ചരിഞ്ഞത്", en: "Slant", img: ["/style/pant-front-slant.jpg"] },
          { v: "straight", ml: "നേരെ", en: "Straight", img: ["/style/pant-front-straight.jpg"] },
          { v: "jeans", ml: "ജീൻസ്", en: "Jeans", img: ["/style/pant-front-jeans.jpg"] },
        ]}
      />
      <Tiles<PantStyle["closure"]>
        title="മുൻഭാഗം അടയ്ക്കൽ"
        en="Front closure"
        testid="sp-closure"
        value={s.closure}
        onChange={(closure) => set({ closure })}
        tiles={[
          { v: "tab", ml: "ടാബ് (ബട്ടൺ + ഹുക്ക്)", en: "Extended tab", img: ["/style/pant-close-tab-outside.jpg", "/style/pant-close-tab-inside.jpg"] },
          { v: "hookbutton", ml: "ഹുക്ക് + ബട്ടൺ", en: "Hook + button", img: ["/style/pant-close-hookbutton.jpg"] },
          { v: "button", ml: "ബട്ടൺ മാത്രം", en: "Button only", img: ["/style/pant-close-button.jpg"] },
          { v: "doublehook", ml: "രണ്ട് ഹുക്ക്", en: "Double hook", img: ["/style/pant-close-doublehook.jpg"] },
          { v: "doublebutton", ml: "രണ്ട് ബട്ടൺ", en: "Double button", img: ["/style/pant-close-doublebutton.jpg"] },
        ]}
      />
      <Tiles<boolean>
        title="ബെൽറ്റ് ലൂപ്പ്"
        en="Belt loops"
        testid="sp-belt"
        value={s.beltLoops}
        onChange={(beltLoops) => set({ beltLoops })}
        tiles={[
          { v: true, ml: "ഉണ്ട്", en: "Yes", draw: <BeltIcon loops /> },
          { v: false, ml: "ഇല്ല", en: "No", draw: <BeltIcon loops={false} /> },
        ]}
      />
      <Tiles<PantStyle["pleats"]>
        title="പ്ലീറ്റ്"
        en="Pleats"
        testid="sp-pleats"
        cols={3}
        value={s.pleats}
        onChange={(pleats) => set({ pleats })}
        tiles={[
          { v: "none", ml: "ഇല്ല", en: "No pleat", draw: <PleatIcon n={0} /> },
          { v: "single", ml: "ഒന്ന്", en: "Single", draw: <PleatIcon n={1} /> },
          { v: "double", ml: "രണ്ട്", en: "Double", draw: <PleatIcon n={2} /> },
        ]}
      />
    </div>
  );
}

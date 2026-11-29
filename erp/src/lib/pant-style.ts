/**
 * Pant style (പാന്റ് സ്റ്റൈൽ) on a PANT measurement record — like the shirt pocket: how this customer likes their
 * trousers, kept with the measurement, printed on the job slip. Null = not recorded (the job slip leaves it out).
 * The website order page uses the same choices (lib/order.ts there).
 */
export type PantStyle = {
  backPockets: 0 | 1 | 2;
  backPocketButton: boolean;
  frontPocket: "slant" | "straight" | "jeans";
  closure: "tab" | "hookbutton" | "button" | "doublehook" | "doublebutton";
  beltLoops: boolean;
  pleats: "none" | "single" | "double";
};

/** SUXUS standard trouser: 2 back pockets without button, slant pocket, extended tab (button + hook), belt loops, no pleat. */
export const DEFAULT_PANT_STYLE: PantStyle = { backPockets: 2, backPocketButton: false, frontPocket: "slant", closure: "tab", beltLoops: true, pleats: "none" };

export const BACK_POCKETS: { v: PantStyle["backPockets"]; ml: string; en: string }[] = [
  { v: 0, ml: "ഇല്ല", en: "None" },
  { v: 1, ml: "ഒന്ന് (വലത്)", en: "One (right)" },
  { v: 2, ml: "രണ്ട്", en: "Two" },
];
export const FRONT_POCKETS: { v: PantStyle["frontPocket"]; ml: string; en: string }[] = [
  { v: "slant", ml: "ചരിഞ്ഞ പോക്കറ്റ്", en: "Slant" },
  { v: "straight", ml: "നേരെയുള്ള പോക്കറ്റ്", en: "Straight" },
  { v: "jeans", ml: "ജീൻസ് മോഡൽ", en: "Jeans style" },
];
export const CLOSURES: { v: PantStyle["closure"]; ml: string; en: string }[] = [
  { v: "tab", ml: "എക്സ്റ്റൻഡഡ് ടാബ് (ബട്ടൺ + ഹുക്ക്)", en: "Extended tab (button + hook)" },
  { v: "hookbutton", ml: "ഹുക്ക് + ബട്ടൺ", en: "Hook + button" },
  { v: "button", ml: "ബട്ടൺ മാത്രം", en: "Button only" },
  { v: "doublehook", ml: "രണ്ട് ഹുക്ക്", en: "Double hook" },
  { v: "doublebutton", ml: "രണ്ട് ബട്ടൺ", en: "Double button" },
];
export const PLEATS: { v: PantStyle["pleats"]; ml: string; en: string }[] = [
  { v: "none", ml: "ഇല്ല", en: "No pleat" },
  { v: "single", ml: "ഒന്ന്", en: "Single" },
  { v: "double", ml: "രണ്ട്", en: "Double" },
];

/** Is this a pant record (the pant style section applies)? */
export const hasPantStyle = (garmentType: string) => garmentType === "Pant / Trouser";

const of = <T>(list: { v: T; ml: string; en: string }[], v: T) => list.find((x) => x.v === v)!;

const FIT_ML: Record<string, string> = { Regular: "റെഗുലർ", Slim: "സ്ലിം", Loose: "ലൂസ് (റിലാക്സ്ഡ്)" };
const FIT_EN: Record<string, string> = { Loose: "Loose (relaxed)" };

/** The extended tab spelled out for the tailor: what goes outside and inside. */
export const TAB_PARTS = { ml: "പുറത്ത് 1 ബട്ടൺ · അകത്ത് 1 ബട്ടൺ + 1 ഹുക്ക് & ബാർ · സിപ്പ്", en: "Outside: 1 button on the tab · Inside: 1 jigger button + 1 hook & bar · Zip fly" };

/** Pant style in words for the job slip and cards: Malayalam and English lines (fit first, from the record's Fit). */
export function pantStyleWords(s: PantStyle | null | undefined, fit?: string | null): { ml: string; en: string }[] | null {
  if (!s) return null;
  const back = of(BACK_POCKETS, s.backPockets);
  return [
    ...(fit ? [{ ml: `ഫിറ്റ്: ${FIT_ML[fit] ?? fit}`, en: `Fit: ${FIT_EN[fit] ?? fit}` }] : []),
    {
      ml: `പിൻ പോക്കറ്റ്: ${back.ml}${s.backPockets ? (s.backPocketButton ? ", ബട്ടൺ ഉള്ളത്" : ", ബട്ടൺ ഇല്ല") : ""}`,
      en: `Back pocket: ${back.en}${s.backPockets ? (s.backPocketButton ? ", with button" : ", no button") : ""}`,
    },
    { ml: `മുൻ പോക്കറ്റ്: ${of(FRONT_POCKETS, s.frontPocket).ml}`, en: `Front pocket: ${of(FRONT_POCKETS, s.frontPocket).en}` },
    s.closure === "tab"
      ? { ml: `എക്സ്റ്റൻഡഡ് ടാബ്: ${TAB_PARTS.ml}`, en: `Closure: extended tab — ${TAB_PARTS.en}` }
      : { ml: `അടയ്ക്കൽ: ${of(CLOSURES, s.closure).ml} · സിപ്പ്`, en: `Closure: ${of(CLOSURES, s.closure).en} · zip fly` },
    { ml: `ബെൽറ്റ് ലൂപ്പ്: ${s.beltLoops ? "ഉണ്ട്" : "ഇല്ല"} · പ്ലീറ്റ്: ${of(PLEATS, s.pleats).ml}`, en: `Belt loops: ${s.beltLoops ? "yes" : "no"} · Pleats: ${of(PLEATS, s.pleats).en}` },
  ];
}

/** Keep only known values (anything else → the SUXUS standard for that choice). */
export function cleanPantStyle(s: Partial<PantStyle> | null | undefined): PantStyle | null {
  if (!s) return null;
  const d = DEFAULT_PANT_STYLE;
  const pick = <T>(list: { v: T }[], v: unknown, def: T) => (list.some((x) => x.v === v) ? (v as T) : def);
  const backPockets = pick(BACK_POCKETS, s.backPockets, d.backPockets);
  return {
    backPockets,
    backPocketButton: backPockets > 0 && !!s.backPocketButton,
    frontPocket: pick(FRONT_POCKETS, s.frontPocket, d.frontPocket),
    closure: pick(CLOSURES, s.closure, d.closure),
    beltLoops: s.beltLoops ?? d.beltLoops,
    pleats: pick(PLEATS, s.pleats, d.pleats),
  };
}

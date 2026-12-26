/**
 * Fabric requirement — how many metres a garment needs before cutting. An ESTIMATE for cutting and for checking
 * stock; stock is still reduced only by the bill.
 *
 * The figures live in Settings → Fabric requirement (editable). A band row means "above the previous row's limit, up
 * to `upTo` inches" (the last row has no limit). Figures are per piece, for a fabric width (default 58 in).
 *
 * Shirt: look up BOTH tables — by recorded chest (the quarter, not the shirt round) and by shirt length — and take the
 * HIGHER figure. A tall thin man needs the length figure, a short heavy man the chest figure. Full or half sleeve comes
 * from the order item's variant (തരം) — never guessed from the measurements.
 * Pant / trouser: Regular or Loose model — the order item's variant.
 */
import { filledFirst, hasFigures } from "./measurements";
import { kindOf, pantModelOfVariant, sleeveOfVariant } from "./variants";

export type BandRow = { width: number; upTo: number | null; full: number; half: number };
export type PantRow = { width: number; model: "Regular" | "Loose"; metres: number };
export type FabricRequirementTables = { shirtChest: BandRow[]; shirtLength: BandRow[]; pant: PantRow[] };

export const DEFAULT_WIDTH = 58;

/** As given by the shop (58 inch fabric). */
const DEFAULT_58: FabricRequirementTables = {
  shirtChest: [
    { width: 58, upTo: 12, full: 1.5, half: 1.3 },
    { width: 58, upTo: 13.5, full: 1.6, half: 1.4 },
    { width: 58, upTo: null, full: 1.8, half: 1.6 },
  ],
  shirtLength: [
    { width: 58, upTo: 29, full: 1.5, half: 1.3 },
    { width: 58, upTo: 31, full: 1.6, half: 1.4 },
    { width: 58, upTo: 33, full: 1.7, half: 1.5 },
    { width: 58, upTo: null, full: 1.8, half: 1.6 },
  ],
  pant: [
    { width: 58, model: "Regular", metres: 1.3 },
    { width: 58, model: "Loose", metres: 1.5 },
  ],
};

/**
 * Narrow (36 inch) fabric — rare in the shop. As given by the shop: the smallest size 2.30 m full sleeve, 2.00 m half
 * sleeve; bigger sizes go up in the same proportion as the 58 inch table (× 1.53, to the nearest 0.05). Editable in
 * Settings.
 */
export const DEFAULT_NARROW: FabricRequirementTables = {
  shirtChest: [
    { width: 36, upTo: 12, full: 2.3, half: 2 },
    { width: 36, upTo: 13.5, full: 2.45, half: 2.15 },
    { width: 36, upTo: null, full: 2.75, half: 2.45 },
  ],
  shirtLength: [
    { width: 36, upTo: 29, full: 2.3, half: 2 },
    { width: 36, upTo: 31, full: 2.45, half: 2.15 },
    { width: 36, upTo: 33, full: 2.6, half: 2.3 },
    { width: 36, upTo: null, full: 2.75, half: 2.45 },
  ],
  pant: [
    { width: 36, model: "Regular", metres: 2 },
    { width: 36, model: "Loose", metres: 2.3 },
  ],
};

/** Saved tables + the default rows of any width they do not have at all (so older settings get the 36 inch rows). */
export function withDefaultWidths(t: FabricRequirementTables): FabricRequirementTables {
  const add = <R extends { width: number }>(mine: R[], def: R[]) => [...mine, ...def.filter((d) => !mine.some((m) => m.width === d.width))];
  return { shirtChest: add(t.shirtChest, DEFAULT_NARROW.shirtChest), shirtLength: add(t.shirtLength, DEFAULT_NARROW.shirtLength), pant: add(t.pant, DEFAULT_NARROW.pant) };
}

/** The shop's figures: 58 inch (most fabrics) + 36 inch (narrow). */
export const DEFAULT_FABRIC_REQUIREMENT: FabricRequirementTables = withDefaultWidths(DEFAULT_58);

/**
 * Fabric width from the fabric's name — 36" / 36 inch / 36in. Most fabrics are 58 inch and do not say so; only a
 * narrow one needs its width in the name (e.g. "Kaki spun cotton 36\"").
 */
export function widthOf(...texts: (string | null | undefined)[]): number {
  const m = texts.filter(Boolean).join(" ").match(/\b(\d{2})\s*(?:"|”|''|inch(?:es)?\b|in\b)/i);
  const w = m ? Number(m[1]) : NaN;
  return w >= 30 && w <= 72 ? w : DEFAULT_WIDTH;
}

/** The width an order item is cut from: its own fabric; else the order bill's fabrics if they share one width. */
export function itemWidth(own: number | null | undefined, billWidths: number[]): number {
  if (own) return own;
  const u = [...new Set(billWidths)];
  return u.length === 1 ? u[0] : DEFAULT_WIDTH;
}

export type Sleeve = "full" | "half";
export type Requirement =
  /** metres per piece and for the whole item (× qty), and which rule decided it */
  | { ok: true; perPiece: number; total: number; rule: string; ruleEn: string; sleeve?: Sleeve; width?: number }
  /** a measurement the tables need is missing */
  | { ok: false; missing: string; missingEn: string };

const n2 = (x: number) => (Math.round(x * 100) / 100).toFixed(2);
const inch = (x: number) => String(Math.round(x * 100) / 100);

/** Rows for one width, sorted by limit (no limit last). */
function bandsFor(rows: BandRow[], width: number) {
  const mine = rows.filter((r) => r.width === width);
  const use = mine.length ? mine : rows.filter((r) => r.width === DEFAULT_WIDTH);
  return [...use].sort((a, b) => (a.upTo ?? Infinity) - (b.upTo ?? Infinity));
}
function bandFigure(rows: BandRow[], width: number, value: number, sleeve: Sleeve) {
  const row = bandsFor(rows, width).find((r) => r.upTo == null || value <= r.upTo);
  return row ? row[sleeve] : null;
}

/** Which garment table applies to an order item name ("Shirt", "School Shirt" → shirt; "Pant", "School Pant" → pant). */
export const tableKindOf = kindOf;

/**
 * The requirement for one order item, from the person's latest measurement of that garment.
 * Returns null for garments the tables do not cover (no line is shown for them).
 */
export function fabricRequirement(
  tables: FabricRequirementTables,
  item: string,
  qty: number,
  m: { values: Record<string, number | null>; fit?: string | null } | null | undefined,
  /** the order item's variant (തരം): Full sleeve / Half sleeve, Regular / Loose model */
  variant: string | null | undefined,
  width = DEFAULT_WIDTH,
): Requirement | null {
  const kind = tableKindOf(item);
  if (!kind) return null;
  tables = withDefaultWidths(tables);
  const pieces = Math.max(1, qty || 1);
  if (kind === "pant") {
    const model = pantModelOfVariant(variant);
    if (!model) return { ok: false, missing: "തരം ഇല്ല (സാധാരണ / ലൂസ്)", missingEn: "variant not set (Regular / Loose model)" };
    const loose = model === "Loose";
    const rows = tables.pant.filter((r) => r.width === width);
    const row = (rows.length ? rows : tables.pant.filter((r) => r.width === DEFAULT_WIDTH)).find((r) => r.model === model);
    if (!row) return { ok: false, missing: "പട്ടികയിൽ ഇല്ല", missingEn: `no ${model} figure in Settings` };
    return { ok: true, perPiece: row.metres, total: row.metres * pieces, rule: loose ? "ലൂസ് മോഡൽ" : "സാധാരണ മോഡൽ", ruleEn: `${model} model`, width: row.width };
  }
  // Shirt: both tables, the higher figure wins. Full or half sleeve: the order item's variant only.
  const sleeve = sleeveOfVariant(variant);
  if (!sleeve) return { ok: false, missing: "തരം ഇല്ല (ഫുൾ / ഹാഫ് കൈ)", missingEn: "variant not set (Full / Half sleeve)" };
  const chest = m?.values?.Chest ?? null;
  const length = m?.values?.Length ?? null;
  if (chest == null || length == null) {
    const what = [chest == null && ["നെഞ്ചളവ്", "chest"], length == null && ["നീളം", "length"]].filter(Boolean) as string[][];
    return { ok: false, missing: `അളവ് ഇല്ല (${what.map((w) => w[0]).join(", ")})`, missingEn: `no ${what.map((w) => w[1]).join(" / ")} measurement` };
  }
  const byChest = bandFigure(tables.shirtChest, width, chest, sleeve);
  const byLength = bandFigure(tables.shirtLength, width, length, sleeve);
  if (byChest == null || byLength == null) return { ok: false, missing: "പട്ടികയിൽ ഇല്ല", missingEn: "the Settings table has no row for this size" };
  const perPiece = Math.max(byChest, byLength);
  const rule =
    byChest === byLength ? `നെഞ്ചളവ് ${inch(chest)}, നീളം ${inch(length)} — രണ്ടും` : byChest > byLength ? `നെഞ്ചളവ് ${inch(chest)} പ്രകാരം` : `നീളം ${inch(length)} പ്രകാരം`;
  const ruleEn = byChest === byLength ? `chest ${inch(chest)} and length ${inch(length)} — both` : byChest > byLength ? `by chest ${inch(chest)}` : `by length ${inch(length)}`;
  const used = bandsFor(tables.shirtChest, width)[0]?.width ?? DEFAULT_WIDTH;
  return { ok: true, perPiece, total: perPiece * pieces, rule, ruleEn, sleeve, width: used };
}

/** "തുണി വേണ്ടത്: 1.70 മീറ്റർ" (+ "2 × 1.70" for several pieces). */
export function requirementText(r: Extract<Requirement, { ok: true }>, qty: number) {
  const narrow = r.width && r.width !== DEFAULT_WIDTH ? ` · ${r.width}" തുണി` : "";
  return `തുണി വേണ്ടത്: ${n2(r.total)} മീറ്റർ${qty > 1 ? ` (${qty} × ${n2(r.perPiece)})` : ""}${narrow}`;
}
export const metres = n2;

/** Short-stock warning (warn only): "ഈ തുണി 1.2 മീറ്ററേ ഉള്ളൂ. 1.70 മീറ്റർ വേണം." */
export function shortText(available: number, need: number) {
  return `ഈ തുണി ${inch(Math.max(0, available))} മീറ്ററേ ഉള്ളൂ. ${n2(need)} മീറ്റർ വേണം.`;
}

/** Order item name → the measurement garment types it uses ("Shirt" ↔ "Shirt", "School Pant" ↔ "Pant / Trouser" …). */
export function garmentTypesFor(item: string, garments: string[]) {
  const it = item.toLowerCase();
  const exact = garments.filter((g) => g.toLowerCase() === it);
  if (exact.length) return exact;
  const words = (s: string) => s.toLowerCase().split(/[^a-z]+/).filter((w) => w.length >= 4);
  return garments.filter((g) => words(g).some((w) => it.includes(w)) || words(item).some((w) => g.toLowerCase().includes(w)));
}

export type ReqMeasure = { id: number; remarks: string | null; wearerId: number | null; garmentType: string; values: Record<string, number | null>; fit: string | null; date: string };

/**
 * The person's records an order item can be cut to, newest first (empty ones last). A garment measured as two types
 * (churidar top + bottom) returns both.
 */
export function measuresFor(measures: ReqMeasure[], item: string, wearerId: number | null, selfId: number | null) {
  const mine = measures.filter((m) => (m.wearerId ?? selfId) === (wearerId ?? selfId));
  const types = garmentTypesFor(item, [...new Set(mine.map((m) => m.garmentType))]);
  return filledFirst(mine.filter((m) => types.includes(m.garmentType)).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id));
}
/** The record it is cut to: the one chosen on the order, else the newest. */
export const measureFor = (measures: ReqMeasure[], item: string, wearerId: number | null, selfId: number | null, chosenId?: number | null) => {
  const list = measuresFor(measures, item, wearerId, selfId);
  return list.find((m) => m.id === chosenId) ?? list[0] ?? null;
};
/** The records to choose from on the order (none when there is nothing to choose, or the garment has two parts). */
export function measureChoices(measures: ReqMeasure[], item: string, wearerId: number | null, selfId: number | null) {
  const list = measuresFor(measures, item, wearerId, selfId).filter((m) => hasFigures(m.values));
  return list.length > 1 && new Set(list.map((m) => m.garmentType)).size === 1 ? list : [];
}

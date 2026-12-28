/**
 * Orders from the shop website (suxus.shop/order): the customer measures a well-fitting shirt / pant of their own,
 * laid flat ("existing garment" method — never on the body), and we turn those figures into the ERP's measurement
 * fields, the same way the cutting master records them in the shop.
 *
 * The website keeps its own copy of these keys (lib/order.ts there): change both together.
 *
 *  Shirt (ERP "Shirt")
 *   chestQ        button-placket outer edge → underarm seam     → Chest (recorded as is; shirt round = ×4 + 2)
 *   stomachQ      the same, at the stomach (between)              → remarks (shirt round ×4 + 2 shown)
 *   waistQ        the same, at the waist (lower)                  → Waist (recorded as is; shirt round = ×4 + 2)
 *   lenShoulder   top of the shoulder by the collar → hem (the one length) → Length
 *   backW         back up, side seam → side seam mid-way down the back (full width, flat) → remarks
 *   neckRound     tape around the buttoned collar (optional)      → remarks
 *   hem           bottom: curved (sides cut up) or straight       → remarks
 *   shoulder      left → right shoulder seam (back view)         → Shoulder
 *   sleeveFull    shoulder seam → cuff edge   (full sleeve)       → Sleeve full
 *   cuffW         cuff buttoned, laid flat, edge to edge          → Cuff = ×2
 *   sleeveHalf    shoulder seam → sleeve hem  (half sleeve)       → Sleeve half
 *   halfEndW      half-sleeve hem, flat width                     → remarks (flat, not ×2)
 *   upperSleeveW  sleeve laid flat, width at the top (biceps)     → Sleeve armpit = ×2
 *   collar        collar button centre → buttonhole centre        → Neck
 *
 *  Pant (ERP "Pant / Trouser") — button and zip closed, laid flat
 *   length        top of waistband → hem, along the outer side    → Length
 *   waistW        waistband, edge to edge                          → Waist = ×2
 *   seatW         widest part of the seat, edge to edge           → Seat = ×2
 *   thighW        one leg just below the crotch, edge to edge     → Thigh = ×2
 *   kneeW         one leg at the knee, edge to edge               → Knee = ×2
 *   bottomW       hem of one leg, edge to edge                    → Bottom = ×2
 */

export const CM_PER_INCH = 2.54;
export type Unit = "in" | "cm";
export type SleeveType = "full" | "half";
export type PocketChoice = "none" | "one" | "two";
export type PantModel = "Regular" | "Slim" | "Loose";
export type PantStyle = {
  backPockets: 0 | 1 | 2;
  backPocketButton: boolean;
  frontPocket: "slant" | "straight" | "jeans";
  closure: "tab" | "hookbutton" | "button" | "doublehook" | "doublebutton";
  beltLoops: boolean;
  pleats: "none" | "single" | "double";
};
const CLOSURE_TEXT: Record<PantStyle["closure"], string> = {
  tab: "extended tab — 1 outer button + inside hook & bar + jigger button, zip",
  hookbutton: "hook + button (regular waistband)",
  button: "button only",
  doublehook: "double hook",
  doublebutton: "double button",
};
/** "2 back pockets (no button) · slant front pocket · extended tab … · belt loops · no pleat" */
export function pantStyleText(s: PantStyle | undefined) {
  if (!s) return "";
  return [
    s.backPockets === 0 ? "no back pocket" : `${s.backPockets} back pocket${s.backPockets === 1 ? " (right)" : "s"} ${s.backPocketButton ? "with button" : "without button"}`,
    `${s.frontPocket} front pocket`,
    CLOSURE_TEXT[s.closure],
    s.beltLoops ? "belt loops" : "no belt loops",
    s.pleats === "none" ? "no pleat" : `${s.pleats} pleat`,
  ].join(" · ");
}

export const SHIRT_KEYS = ["chestQ", "stomachQ", "waistQ", "lenShoulder", "backW", "shoulder", "sleeveFull", "cuffW", "sleeveHalf", "halfEndW", "upperSleeveW", "collar", "neckRound"] as const;
/** Figures a customer may leave empty. */
export const OPTIONAL_KEYS: readonly string[] = ["neckRound", "inseam", "frontRise", "backRise", "seatBackW"];
export type HemShape = "curved" | "straight";
export const PANT_KEYS = ["length", "waistW", "seatW", "thighW", "kneeW", "bottomW", "inseam", "frontRise", "backRise", "seatBackW"] as const;
export type ShirtKey = (typeof SHIRT_KEYS)[number];
export type PantKey = (typeof PANT_KEYS)[number];

/** Which shirt figures the customer must give for a sleeve type (the other sleeve's fields are not asked). */
export function shirtKeysFor(sleeve: SleeveType): ShirtKey[] {
  const common: ShirtKey[] = ["chestQ", "stomachQ", "waistQ", "lenShoulder", "backW", "shoulder", "upperSleeveW", "collar"];
  return sleeve === "full" ? [...common, "sleeveFull", "cuffW"] : [...common, "sleeveHalf", "halfEndW"];
}

/** Plausible range per figure, in inches (a typo such as 115 for 11.5 is caught). */
export const RANGE: Record<ShirtKey | PantKey, [number, number]> = {
  chestQ: [7, 20],
  stomachQ: [7, 22],
  waistQ: [7, 22],
  lenShoulder: [20, 40],
  backW: [16, 34],
  neckRound: [12, 22],
  shoulder: [12, 26],
  sleeveFull: [16, 30],
  cuffW: [3.5, 7],
  sleeveHalf: [5, 14],
  halfEndW: [4, 10],
  upperSleeveW: [4, 11],
  collar: [12, 22],
  length: [26, 48],
  waistW: [11, 28],
  seatW: [15, 32],
  thighW: [8, 18],
  kneeW: [6, 14],
  bottomW: [5, 12],
  inseam: [20, 40],
  frontRise: [7, 16],
  backRise: [10, 22],
  seatBackW: [15, 32],
};

/** metres: cloth for the whole item, as the customer chose it (missing: cloth in pieces, and orders before 28 Dec 2026) */
export type ShirtItem = { garment: "Shirt"; fabricCode: string; qty: number; metres?: number; sleeve: SleeveType; pocket: PocketChoice; hem?: HemShape; m: Partial<Record<ShirtKey, number>> };
export type PantItem = { garment: "Pant"; fabricCode: string; qty: number; metres?: number; model: PantModel; style?: PantStyle; m: Partial<Record<PantKey, number>> };
export type WebOrderItem = ShirtItem | PantItem;

const r2 = (n: number) => Math.round(n * 100) / 100;
/** A typed figure in inches (the ERP's unit). */
export const toInches = (v: number, unit: Unit) => r2(unit === "cm" ? v / CM_PER_INCH : v);

/** The ERP measurement record for one item: garment type, values (inches), fit, remarks and pocket. */
export function erpMeasurement(item: WebOrderItem, unit: Unit) {
  const inch = (v: number | undefined) => (v == null || !Number.isFinite(v) ? null : toInches(v, unit));
  const shown = (v: number | undefined) => (v == null ? "" : `${r2(v)} ${unit}`);
  if (item.garment === "Shirt") {
    const m = item.m;
    const x2 = (v: number | undefined) => (inch(v) == null ? null : r2(inch(v)! * 2));
    const values: Record<string, number | null> = {
      Chest: inch(m.chestQ),
      Waist: inch(m.waistQ),
      Length: inch(m.lenShoulder),
      Shoulder: inch(m.shoulder),
      "Sleeve armpit": x2(m.upperSleeveW),
      Neck: inch(m.collar),
      ...(item.sleeve === "full" ? { "Sleeve full": inch(m.sleeveFull), Cuff: x2(m.cuffW) } : { "Sleeve half": inch(m.sleeveHalf) }),
    };
    // short, so the job slip stays on one page (no arrow characters: the slip font has none)
    const extra = [
      m.stomachQ != null ? `stomach ${r2(m.stomachQ)} (round ${r2(inch(m.stomachQ)! * 4 + 2)} in)` : "",
      m.backW != null ? `back width ${r2(m.backW)}` : "",
      item.sleeve === "half" && m.halfEndW != null ? `sleeve end ${r2(m.halfEndW)}` : "",
      m.neckRound != null ? `neck round ${r2(m.neckRound)}` : "",
    ].filter(Boolean);
    const notes = [
      `Website order — measured on own shirt, laid flat, ${item.sleeve === "full" ? "full" : "half"} sleeve`,
      extra.length ? `${extra.join(", ")} (${unit})` : "",
      item.hem ? `bottom ${item.hem === "straight" ? "straight" : "curved"}` : "",
    ].filter(Boolean);
    const pocket =
      item.pocket === "none"
        ? { count: "none" as const, size: null, width: null, depth: null, shape: null, flap: false }
        : item.pocket === "two"
          ? { count: "two" as const, size: null, width: null, depth: null, shape: null, flap: true, button: true }
          : { count: "one" as const, size: null, width: null, depth: null, shape: null, flap: false };
    return { garmentType: "Shirt", values, fit: null as string | null, remarks: notes.join(" · "), pocket, pantStyle: null as PantStyle | null };
  }
  const m = item.m;
  const x2 = (v: number | undefined) => (inch(v) == null ? null : r2(inch(v)! * 2));
  return {
    garmentType: "Pant / Trouser",
    values: { Length: inch(m.length), Waist: x2(m.waistW), Seat: x2(m.seatW), Thigh: x2(m.thighW), Knee: x2(m.kneeW), Bottom: x2(m.bottomW) } as Record<string, number | null>,
    fit: (item.model === "Loose" ? "Loose" : item.model) as string | null,
    remarks: [
      "Website order — measured on own pant, laid flat",
      [
        m.inseam != null ? `inseam ${r2(m.inseam)}` : "",
        m.frontRise != null ? `front rise ${r2(m.frontRise)}` : "",
        m.backRise != null ? `back rise ${r2(m.backRise)}` : "",
        m.seatBackW != null ? `back seat ${r2(m.seatBackW)}` : "",
      ]
        .filter(Boolean)
        .join(", ")
        .replace(/^(.+)$/, `$1 (${unit})`),
    ]
      .filter(Boolean)
      .join(" · "),
    pocket: null,
    pantStyle: item.style ?? null,
  };
}

/** What each website figure is (for the ERP's order page). */
export const FIGURE_LABEL: Record<ShirtKey | PantKey, string> = {
  chestQ: "Chest — placket edge to underarm seam",
  stomachQ: "Stomach — placket edge to side seam",
  waistQ: "Waist (lower) — placket edge to side seam",
  lenShoulder: "Length — top of the shoulder (by the collar) to hem",
  backW: "Back width — mid-back, side seam to side seam, flat",
  neckRound: "Neck round — around the buttoned collar",
  shoulder: "Shoulder — seam to seam (back)",
  sleeveFull: "Full sleeve — shoulder seam to cuff edge",
  cuffW: "Cuff — width, buttoned, flat",
  sleeveHalf: "Half sleeve — shoulder seam to hem",
  halfEndW: "Half sleeve end — width, flat",
  upperSleeveW: "Upper sleeve — width, flat",
  collar: "Collar — button centre to buttonhole centre",
  length: "Length — waistband top to hem",
  waistW: "Waist — waistband width, flat",
  seatW: "Seat — width, flat",
  thighW: "Thigh — width below crotch, flat",
  kneeW: "Knee — width, flat",
  bottomW: "Bottom — hem width, flat",
  inseam: "Inseam — crotch to hem, inner leg",
  frontRise: "Front rise — waistband top to crotch seam",
  backRise: "Back rise — waistband top (back) to crotch seam",
  seatBackW: "Seat / back width — back, side seam to side seam",
};

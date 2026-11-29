/* Website order: shirt and / or pant in our fabric, measured on the customer's own well-fitting garment laid flat
   (never on the body). The keys and ranges match the ERP (erp/src/lib/web-order.ts) — change both together. */

export type Unit = "in" | "cm";
export type Garment = "Shirt" | "Pant";
export type SleeveType = "full" | "half";
export type PocketChoice = "none" | "one" | "two";
export type PantModel = "Regular" | "Slim" | "Loose";
/** Pant style (SUXUS standard: 2 back pockets without button, slant front pocket, extended tab with button + hook, belt loops, no pleat). */
export type PantStyle = {
  backPockets: 0 | 1 | 2;
  backPocketButton: boolean;
  frontPocket: "slant" | "straight" | "jeans";
  closure: "tab" | "hookbutton" | "button" | "doublehook" | "doublebutton";
  beltLoops: boolean;
  pleats: "none" | "single" | "double";
};
export const DEFAULT_PANT_STYLE: PantStyle = { backPockets: 2, backPocketButton: false, frontPocket: "slant", closure: "tab", beltLoops: true, pleats: "none" };

export const CM_PER_INCH = 2.54;
/** SUXUS chest / waist: the figure × 4 + 2 inches back allowance = the shirt's round. */
export const BACK_ALLOWANCE_IN = 2;

export type Diagram = "shirtFront" | "shirtHalf" | "shirtBack" | "shirtBackHalf" | "collar" | "collarRound" | "pant" | "pantBack";
export type HemShape = "curved" | "straight";

export type Field = {
  key: string;
  garment: Garment;
  /** shown only for this sleeve type */
  sleeve?: SleeveType;
  /** may be left empty */
  optional?: boolean;
  /** reference photo of this measurement (shown first, with the drawing one tap away) */
  photo?: string;
  en: string;
  ml: string;
  start: { en: string; ml: string };
  end: { en: string; ml: string };
  how: string;
  diagram: Diagram;
  /** what the figure becomes (shown to the customer as they type) */
  calc?: { label: string; ml: string; of: (v: number, unit: Unit) => number };
  /** plausible range in inches */
  range: [number, number];
};

const round4 = (v: number, unit: Unit) => v * 4 + (unit === "cm" ? BACK_ALLOWANCE_IN * CM_PER_INCH : BACK_ALLOWANCE_IN);
const twice = (v: number) => v * 2;

export const SHIRT_FIELDS: Field[] = [
  {
    key: "chestQ",
    photo: "/guide/shirt-chestQ.jpg",
    garment: "Shirt",
    en: "Chest",
    ml: "നെഞ്ച്",
    start: { en: "Button placket — outer edge", ml: "ബട്ടൺ പ്ലാക്കറ്റിന്റെ പുറത്തെ എഡ്ജ്" },
    end: { en: "Underarm seam", ml: "കക്ഷത്തിന് താഴെയുള്ള സ്റ്റിച്ചിംഗ്" },
    how: "എല്ലാ ബട്ടണും ഇട്ട് ഷർട്ട് നിരപ്പായി വിരിക്കുക. ബട്ടൺ ഭാഗത്തെ പ്ലാക്കറ്റിന്റെ പുറത്തെ എഡ്ജിൽ നിന്ന് (നടുവിൽ നിന്നല്ല) കക്ഷത്തിന് താഴെയുള്ള സ്റ്റിച്ചിംഗ് വരെ നേരെ അളക്കുക.",
    diagram: "shirtFront",
    calc: { label: "Chest round (× 4 + 2″ back)", ml: "നെഞ്ച് ചുറ്റളവ്", of: round4 },
    range: [7, 20],
  },
  {
    key: "stomachQ",
    photo: "/guide/shirt-stomachQ.jpg",
    garment: "Shirt",
    en: "Stomach",
    ml: "വയർ",
    start: { en: "Button placket — outer edge (at the stomach)", ml: "വയറിന്റെ നിരപ്പിൽ ബട്ടൺ പ്ലാക്കറ്റിന്റെ പുറത്തെ എഡ്ജ്" },
    end: { en: "Side seam", ml: "വശത്തെ സ്റ്റിച്ചിംഗ്" },
    how: "നെഞ്ച് അളന്ന അതേ രീതിയിൽ, വയറിന്റെ നിരപ്പിൽ (നെഞ്ചിനും അരയ്ക്കും ഇടയിൽ) ബട്ടൺ പ്ലാക്കറ്റിന്റെ പുറത്തെ എഡ്ജിൽ നിന്ന് വശത്തെ സ്റ്റിച്ചിംഗ് വരെ അളക്കുക.",
    diagram: "shirtFront",
    calc: { label: "Stomach round (× 4 + 2″ back)", ml: "വയർ ചുറ്റളവ്", of: round4 },
    range: [7, 22],
  },
  {
    key: "waistQ",
    photo: "/guide/shirt-waistQ.jpg",
    garment: "Shirt",
    en: "Waist",
    ml: "അര",
    start: { en: "Button placket — outer edge (at the waist, lower)", ml: "അരയുടെ നിരപ്പിൽ (താഴെ) ബട്ടൺ പ്ലാക്കറ്റിന്റെ പുറത്തെ എഡ്ജ്" },
    end: { en: "Side seam", ml: "വശത്തെ സ്റ്റിച്ചിംഗ്" },
    how: "നെഞ്ച് അളന്ന അതേ രീതിയിൽ, അരയുടെ നിരപ്പിൽ ബട്ടൺ പ്ലാക്കറ്റിന്റെ പുറത്തെ എഡ്ജിൽ നിന്ന് വശത്തെ സ്റ്റിച്ചിംഗ് വരെ അളക്കുക.",
    diagram: "shirtFront",
    calc: { label: "Waist round (× 4 + 2″ back)", ml: "അര ചുറ്റളവ്", of: round4 },
    range: [7, 22],
  },
  {
    key: "lenShoulder",
    photo: "/guide/shirt-lenShoulder.jpg",
    garment: "Shirt",
    en: "Length",
    ml: "നീളം",
    start: { en: "Top of the shoulder, next to the collar", ml: "കോളറിനോട് ചേർന്ന് തോളിന്റെ മുകൾഭാഗം" },
    end: { en: "Bottom hem", ml: "ഷർട്ടിന്റെ താഴത്തെ അറ്റം" },
    how: "ഷർട്ട് നിരപ്പായി വിരിക്കുക. കോളറിനോട് ചേർന്ന് തോളിന്റെ മുകൾഭാഗത്തുനിന്ന് ഷർട്ടിന്റെ താഴത്തെ അറ്റം വരെ നേരെ അളക്കുക. ഷർട്ടിന് ഈ ഒരു നീളം മതി.",
    diagram: "shirtFront",
    range: [20, 40],
  },
  {
    key: "shoulder",
    photo: "/guide/shirt-shoulder.jpg",
    garment: "Shirt",
    en: "Shoulder",
    ml: "തോൾ",
    start: { en: "Left shoulder seam", ml: "ഇടത് ഷോൾഡർ സീം" },
    end: { en: "Right shoulder seam", ml: "വലത് ഷോൾഡർ സീം" },
    how: "ഷർട്ടിന്റെ പിൻഭാഗം മുകളിലാക്കി നിരപ്പായി വയ്ക്കുക. ഇടത് ഷോൾഡർ സീം മുതൽ വലത് ഷോൾഡർ സീം വരെ നേരെ അളക്കുക.",
    diagram: "shirtBack",
    range: [12, 26],
  },
  {
    key: "backW",
    photo: "/guide/shirt-backW.jpg",
    garment: "Shirt",
    en: "Back width",
    ml: "പിൻഭാഗം വീതി",
    start: { en: "Back, mid-way down — one side seam", ml: "പിൻഭാഗത്തിന്റെ നടുവിൽ — ഒരു വശത്തെ സ്റ്റിച്ചിംഗ്" },
    end: { en: "Other side seam", ml: "മറുവശത്തെ സ്റ്റിച്ചിംഗ്" },
    how: "ഷർട്ടിന്റെ പിൻഭാഗം മുകളിലാക്കി നിരപ്പായി വയ്ക്കുക. പിൻഭാഗത്തിന്റെ നടുഭാഗത്ത് (കക്ഷത്തിനും താഴത്തെ അറ്റത്തിനും ഇടയിൽ, അരയേക്കാൾ അല്പം മുകളിൽ) ഒരു വശത്തെ സ്റ്റിച്ചിംഗ് മുതൽ മറുവശം വരെ മുഴുവൻ വീതി അളക്കുക.",
    diagram: "shirtBack",
    range: [16, 34],
  },
  {
    key: "sleeveFull",
    photo: "/guide/shirt-sleeveFull.jpg",
    garment: "Shirt",
    sleeve: "full",
    en: "Full sleeve length",
    ml: "ഫുൾ കൈ നീളം",
    start: { en: "Shoulder seam (sleeve join)", ml: "ഷോൾഡർ സീം" },
    end: { en: "Cuff edge", ml: "കഫിന്റെ അറ്റം" },
    how: "ഷോൾഡർ സീം മുതൽ കഫിന്റെ അറ്റം വരെ സ്ലീവിന്റെ പുറംവശത്തുകൂടി അളക്കുക.",
    diagram: "shirtFront",
    range: [16, 30],
  },
  {
    key: "cuffW",
    photo: "/guide/shirt-cuffW.jpg",
    garment: "Shirt",
    sleeve: "full",
    en: "Cuff width",
    ml: "കഫ് വീതി",
    start: { en: "Cuff — one edge", ml: "കഫിന്റെ ഒരു അറ്റം" },
    end: { en: "Cuff — other edge", ml: "മറുവശത്തെ അറ്റം" },
    how: "കഫിന്റെ ബട്ടൺ ഇട്ട് അടച്ച് നിരപ്പായി വയ്ക്കുക. ഒരു അറ്റത്തുനിന്ന് മറുവശത്തെ അറ്റം വരെ വീതി അളക്കുക.",
    diagram: "shirtFront",
    calc: { label: "Cuff round (× 2)", ml: "കഫ് ചുറ്റളവ്", of: twice },
    range: [3.5, 7],
  },
  {
    key: "sleeveHalf",
    photo: "/guide/shirt-sleeveHalf.jpg",
    garment: "Shirt",
    sleeve: "half",
    en: "Half sleeve length",
    ml: "ഹാഫ് കൈ നീളം",
    start: { en: "Shoulder seam (sleeve join)", ml: "ഷോൾഡർ സീം" },
    end: { en: "Sleeve hem", ml: "ഹാഫ് സ്ലീവിന്റെ താഴത്തെ അറ്റം" },
    how: "ഷോൾഡർ സീം മുതൽ ഹാഫ് സ്ലീവിന്റെ താഴത്തെ അറ്റം വരെ അളക്കുക.",
    diagram: "shirtHalf",
    range: [5, 14],
  },
  {
    key: "halfEndW",
    photo: "/guide/shirt-halfEndW.jpg",
    garment: "Shirt",
    sleeve: "half",
    en: "Half sleeve end width",
    ml: "ഹാഫ് സ്ലീവ് അറ്റത്തെ വീതി",
    start: { en: "Sleeve hem — one side", ml: "സ്ലീവ് അറ്റം — ഒരു വശം" },
    end: { en: "Sleeve hem — other side", ml: "മറുവശം" },
    how: "സ്ലീവിന്റെ താഴത്തെ അറ്റം നിരപ്പായി വയ്ക്കുക. ഒരു വശത്തുനിന്ന് മറുവശം വരെ വീതി അളക്കുക (× 2 വേണ്ട).",
    diagram: "shirtHalf",
    range: [4, 10],
  },
  {
    key: "upperSleeveW",
    photo: "/guide/shirt-upperSleeveW.jpg",
    garment: "Shirt",
    en: "Upper sleeve width",
    ml: "കൈയുടെ മുകൾഭാഗം വീതി",
    start: { en: "Sleeve — outer fold", ml: "സ്ലീവിന്റെ പുറത്തെ മടക്ക്" },
    end: { en: "Sleeve — underarm side", ml: "കക്ഷ ഭാഗത്തെ അറ്റം" },
    how: "ഷർട്ട് നിരപ്പായി വിരിക്കുക. സ്ലീവിന്റെ മുകൾഭാഗത്ത് (ബൈസെപ്സ് ഭാഗം) ഒരു വശത്തുനിന്ന് മറുവശം വരെ നേരെ അളക്കുക. കൈയിൽ ടേപ്പ് ചുറ്റിയല്ല.",
    diagram: "shirtFront",
    calc: { label: "Upper sleeve round (× 2)", ml: "ചുറ്റളവ്", of: twice },
    range: [4, 11],
  },
  {
    key: "collar",
    photo: "/guide/shirt-collar.jpg",
    garment: "Shirt",
    en: "Collar",
    ml: "കോളർ",
    start: { en: "Collar button centre", ml: "കോളർ ബട്ടൺ സെന്റർ" },
    end: { en: "Buttonhole centre", ml: "ബട്ടൺ ഹോൾ സെന്റർ" },
    how: "കോളർ തുറന്ന് നിരപ്പായി വയ്ക്കുക. കോളർ ബട്ടണിന്റെ നടുവിൽ നിന്ന് ബട്ടൺ ഹോളിന്റെ നടുവരെ അളക്കുക.",
    diagram: "collar",
    range: [12, 22],
  },
  {
    key: "neckRound",
    garment: "Shirt",
    optional: true,
    en: "Neck round (optional)",
    ml: "കഴുത്ത് ചുറ്റളവ്",
    start: { en: "Collar buttoned — tape around the collar", ml: "കോളർ ബട്ടൺ ഇട്ട്, കോളറിന് ചുറ്റും ടേപ്പ്" },
    end: { en: "Back to the start", ml: "തുടങ്ങിയ സ്ഥലം വരെ" },
    how: "കോളറിന്റെ ബട്ടൺ ഇട്ട്, കോളറിന്റെ അകത്തുകൂടി ടേപ്പ് ഒരു റൗണ്ട് ചുറ്റി അളക്കുക. ഉറപ്പില്ലെങ്കിൽ ഒഴിവാക്കാം.",
    diagram: "collarRound",
    range: [12, 22],
  },
];

export const PANT_FIELDS: Field[] = [
  {
    key: "waistW",
    garment: "Pant",
    photo: "/guide/pant-waistW.jpg",
    en: "Waist width (half)",
    ml: "അര",
    start: { en: "Waistband — one side edge", ml: "അരപ്പട്ട — ഒരു വശം" },
    end: { en: "Waistband — other side edge", ml: "മറുവശം" },
    how: "ബട്ടണും സിപ്പും ഇട്ട് പാന്റ് നിരപ്പായി വിരിക്കുക. അരപ്പട്ട ഒരു വശത്തുനിന്ന് മറുവശം വരെ നേരെ അളക്കുക.",
    diagram: "pant",
    calc: { label: "Waist round (× 2)", ml: "ചുറ്റളവ്", of: twice },
    range: [11, 28],
  },
  {
    key: "seatW",
    garment: "Pant",
    photo: "/guide/pant-seatW.jpg",
    en: "Hip / seat width (half)",
    ml: "സീറ്റ്",
    start: { en: "Widest part — one side seam", ml: "ഏറ്റവും വീതിയുള്ള ഭാഗം — ഒരു വശം" },
    end: { en: "Other side seam", ml: "മറുവശം" },
    how: "മുൻഭാഗം മുകളിലാക്കി, ഇടുപ്പിന്റെ ഏറ്റവും വീതിയുള്ള ഭാഗത്ത് (സിപ്പിന്റെ താഴത്തെ അറ്റത്തിന്റെ നിരപ്പിൽ) ഒരു വശം മുതൽ മറുവശം വരെ അളക്കുക.",
    diagram: "pant",
    calc: { label: "Seat round (× 2)", ml: "ചുറ്റളവ്", of: twice },
    range: [15, 32],
  },
  {
    key: "thighW",
    garment: "Pant",
    photo: "/guide/pant-thighW.jpg",
    en: "Thigh width (half)",
    ml: "തുട",
    start: { en: "One leg at crotch level — outer side", ml: "കവടിയുടെ നിരപ്പിൽ — പുറംവശം" },
    end: { en: "Inner side", ml: "അകംവശം" },
    how: "ഒരു കാലിന്റെ, കവടിയുടെ (crotch) നിരപ്പിൽ പുറംവശത്തുനിന്ന് അകംവശം വരെ വീതി അളക്കുക.",
    diagram: "pant",
    calc: { label: "Thigh round (× 2)", ml: "ചുറ്റളവ്", of: twice },
    range: [8, 18],
  },
  {
    key: "kneeW",
    garment: "Pant",
    photo: "/guide/pant-kneeW.jpg",
    en: "Knee width (half)",
    ml: "മുട്ട്",
    start: { en: "One leg at the knee — one side", ml: "മുട്ടിന്റെ നിരപ്പിൽ — ഒരു വശം" },
    end: { en: "Other side", ml: "മറുവശം" },
    how: "ഒരു കാലിന്റെ മുട്ടിന്റെ നിരപ്പിൽ ഒരു വശത്തുനിന്ന് മറുവശം വരെ വീതി അളക്കുക.",
    diagram: "pant",
    calc: { label: "Knee round (× 2)", ml: "ചുറ്റളവ്", of: twice },
    range: [6, 14],
  },
  {
    key: "bottomW",
    garment: "Pant",
    photo: "/guide/pant-bottomW.jpg",
    en: "Bottom width (half, leg opening)",
    ml: "ബോട്ടം",
    start: { en: "Hem — one side", ml: "താഴത്തെ അറ്റം — ഒരു വശം" },
    end: { en: "Hem — other side", ml: "മറുവശം" },
    how: "ഒരു കാലിന്റെ താഴത്തെ അറ്റം ഒരു വശത്തുനിന്ന് മറുവശം വരെ വീതി അളക്കുക.",
    diagram: "pant",
    calc: { label: "Bottom round (× 2)", ml: "ചുറ്റളവ്", of: twice },
    range: [5, 12],
  },
  {
    key: "length",
    garment: "Pant",
    photo: "/guide/pant-length.jpg",
    en: "Outseam length (full length)",
    ml: "നീളം",
    start: { en: "Top of the waistband", ml: "അരപ്പട്ടയുടെ മുകൾഭാഗം" },
    end: { en: "Bottom hem", ml: "താഴത്തെ അറ്റം" },
    how: "അരപ്പട്ടയുടെ മുകളിൽ നിന്ന് പുറംവശത്തുകൂടി താഴത്തെ അറ്റം വരെ അളക്കുക.",
    diagram: "pant",
    range: [26, 48],
  },
  {
    key: "inseam",
    optional: true,
    garment: "Pant",
    photo: "/guide/pant-inseam.jpg",
    en: "Inseam length (optional)",
    ml: "അകം നീളം",
    start: { en: "Crotch point (inner seam join)", ml: "കവടി (അകത്തെ സ്റ്റിച്ചിംഗ് ചേരുന്ന സ്ഥലം)" },
    end: { en: "Bottom hem", ml: "താഴത്തെ അറ്റം" },
    how: "കവടിയിൽ അകത്തെ സ്റ്റിച്ചിംഗുകൾ ചേരുന്ന സ്ഥലത്തുനിന്ന് കാലിന്റെ അകംവശത്തുകൂടി താഴത്തെ അറ്റം വരെ അളക്കുക.",
    diagram: "pant",
    range: [20, 40],
  },
  {
    key: "frontRise",
    optional: true,
    garment: "Pant",
    photo: "/guide/pant-frontRise.jpg",
    en: "Front rise (optional)",
    ml: "മുൻ റൈസ്",
    start: { en: "Top of the waistband (front)", ml: "മുൻഭാഗം — അരപ്പട്ടയുടെ മുകൾഭാഗം" },
    end: { en: "Crotch seam", ml: "കവടിയിലെ സ്റ്റിച്ചിംഗ്" },
    how: "മുൻഭാഗം മുകളിലാക്കി, അരപ്പട്ടയുടെ മുകളിൽ നിന്ന് സിപ്പിന്റെ വരിയിലൂടെ കവടിയിലെ സ്റ്റിച്ചിംഗ് വരെ നേരെ അളക്കുക.",
    diagram: "pant",
    range: [7, 16],
  },
  {
    key: "backRise",
    optional: true,
    garment: "Pant",
    photo: "/guide/pant-backRise.jpg",
    en: "Back rise (optional)",
    ml: "പിൻ റൈസ്",
    start: { en: "Top of the waistband (back)", ml: "പിൻഭാഗം — അരപ്പട്ടയുടെ മുകൾഭാഗം" },
    end: { en: "Crotch seam", ml: "കവടിയിലെ സ്റ്റിച്ചിംഗ്" },
    how: "പിൻഭാഗം മുകളിലാക്കി, അരപ്പട്ടയുടെ മുകളിൽ നിന്ന് നടുവിലെ സ്റ്റിച്ചിംഗിലൂടെ കവടി വരെ നേരെ അളക്കുക.",
    diagram: "pantBack",
    range: [10, 22],
  },
  {
    key: "seatBackW",
    optional: true,
    garment: "Pant",
    photo: "/guide/pant-seatBackW.jpg",
    en: "Seat / back width (optional)",
    ml: "പിൻ സീറ്റ് വീതി",
    start: { en: "Back, at seat level — one side seam", ml: "പിൻഭാഗം, സീറ്റിന്റെ നിരപ്പിൽ — ഒരു വശം" },
    end: { en: "Other side seam", ml: "മറുവശം" },
    how: "പിൻഭാഗം മുകളിലാക്കി, സീറ്റിന്റെ (ഇടുപ്പിന്റെ) നിരപ്പിൽ ഒരു വശത്തെ സ്റ്റിച്ചിംഗ് മുതൽ മറുവശം വരെ അളക്കുക.",
    diagram: "pantBack",
    range: [15, 32],
  },
];

export const fieldsFor = (g: Garment, sleeve: SleeveType) => (g === "Shirt" ? SHIRT_FIELDS.filter((f) => !f.sleeve || f.sleeve === sleeve) : PANT_FIELDS);

export const toInches = (v: number, unit: Unit) => (unit === "cm" ? v / CM_PER_INCH : v);
export const convert = (v: number, from: Unit, to: Unit) => (from === to ? v : to === "cm" ? v * CM_PER_INCH : v / CM_PER_INCH);
export const fmt = (n: number) => String(Math.round(n * 100) / 100);
export const inRange = (f: Field, v: number, unit: Unit) => {
  const i = toInches(v, unit);
  return i >= f.range[0] && i <= f.range[1];
};

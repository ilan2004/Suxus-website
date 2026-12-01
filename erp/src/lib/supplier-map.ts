/**
 * Supplier master + the Owner-approved mapping of catalogues to suppliers (decision of 01-12-2026):
 *   - every OLD catalogue (the handover PDFs, Mukesh, the Shree palette / Supremo Matty) → Shree Uniforms, Erode
 *   - every NEW catalogue (Qmax World, Wocky Tocky, Sangam, Beavor, Sagar, Birla × Valji Premier) → AMCOR, Manjeri
 *   - Accord → supplier not assigned (pending identification) — never guessed
 * Brand identity (what the customer knows) is kept apart from supplier identity (who we buy from).
 * Pure module (no database, no server-only): used by the data fix, the catalogue import and the tests.
 */
export const SUPPLIER_MASTERS = [
  { code: "SHREE-ERODE", name: "Shree Uniforms, Erode", place: "Erode", note: "Master supplier for the OLD catalogues (Owner decision 01-12-2026)" },
  { code: "AMCOR-MANJERI", name: "AMCOR, Manjeri", place: "Manjeri", note: "Master supplier for the NEW catalogues (Owner decision 01-12-2026)" },
] as const;
export type MasterCode = (typeof SUPPLIER_MASTERS)[number]["code"];

export type CatalogueMapping = {
  /** null = no supplier (pending identification) */
  supplier: MasterCode | null;
  assignment: "assigned" | "pending_identification";
  brand: string;
  /** null = the importer names it from the PDF */
  catalogue: string | null;
  basis: string;
};

const BASIS = "Owner-approved mapping 01-12-2026";

/** Old catalogues, matched on the PDF file name (upper-cased). First match wins. */
const OLD: { re: RegExp; brand: string; catalogue: string }[] = [
  { re: /MINI\s*EXPRESS/, brand: "Shree Uniforms", catalogue: "MiniXpress" },
  { re: /MINI\s*HUB/, brand: "Shree Uniforms", catalogue: "Mini Hub" },
  { re: /FAST\s*TRACK/, brand: "Shree Uniforms", catalogue: "FastTrack" },
  { re: /GWALIOR/, brand: "Shree Uniforms", catalogue: "Colour palette (Gwalior)" },
  { re: /SUPREMO|SHREE\s*(UNIFORM)?S?\s*(COLOUR|COLOR)?\s*PALETTE?/, brand: "Shree Uniforms", catalogue: "Shree palette / Supremo Matty" },
  { re: /INOX/, brand: "Darshan Valji", catalogue: "INOX P/V Shirting" },
  { re: /DORIAN\s*GREY/, brand: "Darshan Valji", catalogue: "Dorian Grey P/C Shirting" },
  { re: /MUKESH/, brand: "Mukesh Uniform", catalogue: "Colour card / Spun-tex shirting" },
  { re: /SPARSH/, brand: "Sparsh Fab", catalogue: "Colour swatch card" },
];

/** New catalogues (AMCOR). Birla × Valji is tested before the old "Darshan Valji" names. */
const NEW: { re: RegExp; brand: string }[] = [
  { re: /BIRLA|VALJI\s*PREMIER/, brand: "Birla × Valji Premier" },
  { re: /QMAX|FORD\s*PLUS|ORCHID\s*PLUS|HOTSPUN|FEELZ|UNIFORM\s*BAZAAR|CORPORATE\s*CULTURE/, brand: "Qmax World" },
  { re: /WOCKY|TOCKY|VISTARA/, brand: "Wocky Tocky" },
  { re: /SANGAM|STARLINE/, brand: "Sangam" },
  { re: /BEAVOR|BEOVAR/, brand: "Beavor" },
  { re: /SAGAR/, brand: "Sagar" },
];

/** What a catalogue PDF (or brand name) maps to, or null when it is in no approved list (never guessed). */
export function mapCatalogue(nameOrBrand: string): CatalogueMapping | null {
  const n = nameOrBrand.toUpperCase();
  if (/ACCORD/.test(n)) return { supplier: null, assignment: "pending_identification", brand: "Accord", catalogue: null, basis: "Accord — supplier not yet identified (Owner decision 01-12-2026)" };
  for (const t of NEW) if (t.re.test(n)) return { supplier: "AMCOR-MANJERI", assignment: "assigned", brand: t.brand, catalogue: null, basis: BASIS };
  for (const t of OLD) if (t.re.test(n)) return { supplier: "SHREE-ERODE", assignment: "assigned", brand: t.brand, catalogue: t.catalogue, basis: BASIS };
  return null;
}

/** The supplier name shown for a request with no supplier. */
export const NO_SUPPLIER = "Supplier not assigned";

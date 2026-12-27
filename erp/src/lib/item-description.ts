/**
 * The customer-facing "Item description" of a fabric (website detail view). Written once per Brand / Quality; one fabric
 * can have its own text instead. Safe on the client.
 */
export const DESCRIPTION_MAX = 1500;

/** One quality = the same Brand / Quality, whatever the capitals and spaces. */
export const qualityKey = (brand: string | null | undefined) => (brand ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** Tidy text, line breaks kept; empty = null. */
export const cleanDescription = (s: string | null | undefined) => (s ?? "").replace(/\r\n?/g, "\n").replace(/[ \t]+\n/g, "\n").trim() || null;

/** Quality key → its text. */
export type QualityTexts = Record<string, string>;

/** Yarn count of linen from the name, else the composition: "25 Lea × 25 Lea" → "25", "60 × 60 Lea" → "60", "40 × 60 Lea" → "40 × 60". */
export function leaOf(...texts: (string | null | undefined)[]): string | null {
  for (const t of texts) {
    const two = t?.match(/(\d{2,3})\s*(?:lea)?\s*[x×*]\s*(\d{2,3})\s*lea\b/i);
    if (two) return two[1] === two[2] ? two[1] : `${two[1]} × ${two[2]}`;
    const one = t?.match(/(\d{2,3})\s*lea\b/i);
    if (one) return one[1];
  }
  return null;
}

/** What the customer reads: the fabric's own text, else its quality's. */
export const descriptionOf = (f: { brand: string; itemDescription: string | null }, texts: QualityTexts) => f.itemDescription || texts[qualityKey(f.brand)] || null;

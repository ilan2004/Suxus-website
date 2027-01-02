import { isPiece } from "./units";

/** Most labels one print may hold, so a wrong stock figure cannot feed a whole roll. */
export const MAX_LABELS = 500;

/**
 * How many labels a fabric gets.
 * "stock": items sold in whole pieces get one label per piece in stock (5 pieces → 5 labels; 0 or less → 1, so a
 *   label can still be printed); cloth sold by the metre gets one label (one per roll).
 * "one": one label each.
 * `copies` multiplies either.
 */
export function labelCount(f: { unit: string | null | undefined }, balance: number | undefined, per: "stock" | "one", copies = 1): number {
  const base = per === "stock" && isPiece(f.unit) ? Math.max(1, Math.floor(balance ?? 0)) : 1;
  return base * copies;
}

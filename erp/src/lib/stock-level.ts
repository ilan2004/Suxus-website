/**
 * How much of a fabric is left, as the shop wants to see it:
 * - out: nothing left (0 or less) — "No stock", shown red
 * - low: uniform cloth (Type "Uniform …", bought in bulk) below the Settings level (5 m) — shown yellow
 * - ok: everything else. Display fabrics are kept at one piece or 1.5–1.6 m on purpose, so a little stock is not a warning.
 */
export type StockLevel = "out" | "low" | "ok";

export const isUniformCloth = (type: string | null | undefined) => /uniform/i.test(type ?? "");

export function stockLevel(f: { balanceMtr: number; type?: string | null; unit?: string | null }, uniformLowMtr: number): StockLevel {
  if (f.balanceMtr <= 0) return "out";
  if (f.unit !== "piece" && isUniformCloth(f.type) && f.balanceMtr < uniformLowMtr) return "low";
  return "ok";
}

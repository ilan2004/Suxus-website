/**
 * MRP. The supplier's MRP when the bill gives one; otherwise automatic: the selling price + the Settings % (20 by
 * default), rounded up to the next ₹10. An automatic MRP follows the selling price; a supplier's or typed one stays.
 */
export type MrpSource = "supplier" | "hand" | "auto";

export function autoMrp(saleRate: number | null | undefined, pct: number) {
  const r = Number(saleRate ?? 0);
  if (!(r > 0)) return null;
  return Math.ceil((r * (1 + pct / 100)) / 10 - 1e-9) * 10;
}

/** The selling price is above the MRP (a warning — selling above MRP is not allowed). */
export const aboveMrp = (price: number | null | undefined, mrp: number | null | undefined) => mrp != null && mrp > 0 && Number(price ?? 0) > mrp + 0.001;

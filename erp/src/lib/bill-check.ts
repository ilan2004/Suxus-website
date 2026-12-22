/** Scan bill checks, shared by the review screen and the server (the same rule on both sides). */

/** ₹ difference allowed between printed figures and the sum (paise rounding on bills) */
export const BILL_TOLERANCE = 1;
/** GST rates a line amount may already include (amounts-include-GST bills) */
export const GST_RATES = [5, 12, 18, 28];
const r2 = (n: number) => Math.round(n * 100) / 100;

export type CheckLine = { lineNo: number; qty: number; rate: number; amount: number };
export type CheckBill = { lines: CheckLine[]; discount: number; freight: number; gst: number; roundOff: number; total: number; amountsIncludeGst?: boolean };

/** One line: qty × rate = amount (or, on a bill whose line amounts include GST, qty × rate + 5 / 12 / 18 / 28 %). */
export function lineMatches(l: CheckLine, includeGst: boolean) {
  const base = r2(l.qty * l.rate);
  if (Math.abs(base - l.amount) <= BILL_TOLERANCE) return true;
  // per-line rounding of the GST: allow a rupee per line
  return includeGst && GST_RATES.some((g) => Math.abs(r2(base * (1 + g / 100)) - l.amount) <= BILL_TOLERANCE);
}

/** Most priced lines equal qty × rate plus a GST rate (and not qty × rate itself) → the line amounts include GST. */
export function detectAmountsIncludeGst(lines: CheckLine[]) {
  const priced = lines.filter((l) => l.qty > 0 && l.rate > 0 && l.amount > 0);
  if (!priced.length) return false;
  const plain = priced.filter((l) => lineMatches(l, false)).length;
  const withGst = priced.filter((l) => !lineMatches(l, false) && lineMatches(l, true)).length;
  return withGst > plain && withGst >= Math.ceil(priced.length / 2);
}

/**
 * Lines that do not agree, and the bill total: items − discount + freight + GST ± round-off. When the line amounts
 * already include GST, the GST is not added again.
 */
export function billDifferences(d: CheckBill) {
  const inc = !!d.amountsIncludeGst;
  const lineErrors = d.lines.filter((l) => !lineMatches(l, inc)).map((l) => l.lineNo);
  const items = r2(d.lines.reduce((s, l) => s + l.amount, 0));
  const sum = r2(items - d.discount + d.freight + (inc ? 0 : d.gst) + d.roundOff);
  const totalDiff = r2(d.total - sum);
  return { lineErrors, items, sum, totalDiff, ok: !lineErrors.length && Math.abs(totalDiff) <= BILL_TOLERANCE };
}

/** Supplier "payment" mode for goods billed but not received (Scan bill → Short): lowers what we owe, no cash moves. */
export const SHORT_CREDIT = "Short credit";

/** Scan bill checks, shared by the review screen and the server (the same rule on both sides). */

/** ₹ difference allowed between printed figures and the sum (paise rounding on bills) */
export const BILL_TOLERANCE = 1;
const r2 = (n: number) => Math.round(n * 100) / 100;

export type CheckLine = { lineNo: number; qty: number; rate: number; amount: number };
export type CheckBill = { lines: CheckLine[]; discount: number; freight: number; gst: number; roundOff: number; total: number };

/** Lines where qty × rate ≠ amount, and items − discount + freight + GST ± round-off against the bill total. */
export function billDifferences(d: CheckBill) {
  const lineErrors = d.lines.filter((l) => Math.abs(r2(l.qty * l.rate) - l.amount) > BILL_TOLERANCE).map((l) => l.lineNo);
  const items = r2(d.lines.reduce((s, l) => s + l.amount, 0));
  const sum = r2(items - d.discount + d.freight + d.gst + d.roundOff);
  const totalDiff = r2(d.total - sum);
  return { lineErrors, items, sum, totalDiff, ok: !lineErrors.length && Math.abs(totalDiff) <= BILL_TOLERANCE };
}

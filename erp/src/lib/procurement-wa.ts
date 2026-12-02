/**
 * WhatsApp messages to a supplier: the enquiry for one fabric (supplier request) and the purchase order.
 * They open in WhatsApp with the text ready (https://wa.me/…); a person checks it and presses Send — nothing is sent
 * by itself. Customer names never go to the supplier.
 */

type Shop = { name: string; tagline?: string; phone?: string };

const shopLine = (s: Shop) => [s.name, s.tagline].filter(Boolean).join(" ") + (s.phone ? ` (${s.phone})` : "");
/** "MINI HUB (1).pdf" → "MINI HUB" — the catalogue name as the supplier knows it. */
export const catalogueName = (pdf: string | null | undefined) =>
  (pdf ?? "").replace(/\.pdf$/i, "").replace(/\s*\(\d+\)\s*$/, "").replace(/\s+\d{1,2}-\d{1,2}-\d{2,4}(\s+\d{1,2}[.:]\d{2})?$/, "").trim();
/** Descriptions made from the catalogue carry the PDF file name ("Mercury · MINI EXPRESS 12-08-26 10.20.pdf p10") —
 *  the supplier gets "Mercury · MINI EXPRESS page 10". */
export const cleanDesc = (d: string | null | undefined) =>
  (d ?? "").replace(/(\s*)([^·]+?)\.pdf\s+p(\d+)/gi, (_, sp: string, name: string, pg: string) => `${sp}${catalogueName(name + ".pdf")} page ${pg}`).trim();
const mtr = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} m`;
const inr = (n: number) => `₹${n.toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
const dmy = (d: string | null | undefined) => (d ? d.slice(0, 10).split("-").reverse().join("-") : "");

export type AskInput = {
  reqNo: string;
  supplierName: string;
  fabricCode: string;
  fabricDesc?: string | null;
  metres: number;
  /** from the catalogue, when the request was made from a catalogue swatch */
  swatch?: { sourcePdf: string; page: number; collection: string | null; image: string | null } | null;
  /** asking again (an answer is older than a few days, or we need to re-check) */
  again?: boolean;
};

/** "Do you have this fabric?" — catalogue, page, code, metres, the swatch photo and what to reply with. */
export function supplierAskText(r: AskInput, shop: Shop) {
  const lines = [
    `Hello ${r.supplierName},`,
    `This is ${shopLine(shop)}.`,
    "",
    r.again ? "Please confirm again — do you still have this fabric?" : "Do you have this fabric?",
  ];
  if (r.swatch) {
    lines.push(`• Catalogue: ${catalogueName(r.swatch.sourcePdf)} — page ${r.swatch.page}`);
    if (r.swatch.collection) lines.push(`• Range: ${r.swatch.collection}`);
  }
  lines.push(`• Code / shade: ${r.fabricCode}`);
  // the catalogue lines above already say what the description would (range, catalogue, page)
  if (r.fabricDesc && !r.swatch) lines.push(`• ${cleanDesc(r.fabricDesc)}`);
  lines.push(`• Metres needed: ${mtr(r.metres)}`);
  if (r.swatch?.image) lines.push(`• Photo: ${r.swatch.image}`);
  lines.push("", "Please reply with: metres available, rate per metre, and how many days for delivery.", `Our ref: ${r.reqNo}`, "Thank you");
  return lines.join("\n");
}

export type PoInput = {
  poNo: string;
  supplierName: string;
  orderDate: string;
  expectedDate?: string | null;
  note?: string | null;
  total: number;
  lines: { fabricCode: string; description?: string | null; metres: number; rate: number; amount: number }[];
};

/** The purchase order as a WhatsApp message (rates only when the person sending may see them). */
export function poText(po: PoInput, shop: Shop, withRates: boolean) {
  const lines = [
    `Hello ${po.supplierName},`,
    `ORDER CONFIRMED — ${shopLine(shop)}`,
    `Purchase order ${po.poNo} · ${dmy(po.orderDate)}`,
    "",
  ];
  po.lines.forEach((l, i) => {
    const desc = l.description ? ` (${cleanDesc(l.description)})` : "";
    lines.push(`${i + 1}. ${l.fabricCode}${desc} — ${mtr(l.metres)}${withRates ? ` × ${inr(l.rate)}/m = ${inr(l.amount)}` : ""}`);
  });
  if (withRates) lines.push(`Total: ${inr(po.total)}`);
  if (po.expectedDate) lines.push("", `Please deliver by ${dmy(po.expectedDate)}.`);
  if (po.note) lines.push(`Note: ${po.note}`);
  lines.push("", "Please confirm and send the bill with the goods. Thank you");
  return lines.join("\n");
}

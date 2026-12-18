/**
 * Stock unit of a Fabric Stock item: "metre" (cloth — the default) or "piece" (gift boxes and other items sold whole).
 * Bought / sold / balance and bill quantities are stored in the item's own unit; metre totals never include pieces.
 */
export type StockUnit = "metre" | "piece";
export const UNITS: StockUnit[] = ["metre", "piece"];

export const unitOf = (u: string | null | undefined): StockUnit => (u === "piece" ? "piece" : "metre");
export const isPiece = (u: string | null | undefined) => unitOf(u) === "piece";

/** Short unit after a figure: "m" / "pcs". */
export const unitShort = (u: string | null | undefined) => (isPiece(u) ? "pcs" : "m");
/** Unit in words, for headings and labels. */
export const unitWord = (u: string | null | undefined) => (isPiece(u) ? "Pieces" : "Metres");
export const unitWordMl = (u: string | null | undefined) => (isPiece(u) ? "എണ്ണം" : "മീറ്റർ");
/** "/m" or "/pc" after a rate. */
export const perUnit = (u: string | null | undefined) => (isPiece(u) ? "/pc" : "/m");

const fmt = (n: number, piece: boolean) => (piece ? String(Math.round(n)) : String(Math.round(n * 100) / 100));
/** "4.6 m" · "3 pcs" */
export const qty = (n: number | null | undefined, u: string | null | undefined) => `${fmt(Number(n ?? 0), isPiece(u))} ${unitShort(u)}`;

/** Excel / form text → unit: "Piece", "pcs", "Nos" … → piece; blank or anything else → metre. */
export const parseUnit = (v: unknown): StockUnit => (/^\s*(pc|pcs|piece|pieces|nos?|no\.?|each|box(es)?)\s*$/i.test(String(v ?? "")) ? "piece" : "metre");

/** Whole numbers only for pieces. */
export const validQty = (n: number, u: string | null | undefined) => !isPiece(u) || Number.isInteger(n);

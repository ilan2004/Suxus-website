/**
 * Procurement rules as pure functions (no database): the server actions call them, and the tests exercise them directly.
 * Suppliers are compared by supplier ID only — never by name.
 */
export type SupplierRef = { reqNo: string; supplierId: number | null };

/** A problem with putting these requests on ONE purchase order (supplier side), or null when they can go together. */
export function poSupplierProblem(rows: SupplierRef[]): string | null {
  const missing = rows.find((r) => r.supplierId == null);
  if (missing) return `${missing.reqNo}: supplier not assigned — assign the supplier first`;
  if (new Set(rows.map((r) => r.supplierId)).size > 1) return "One purchase order is for one supplier — these requests are for different suppliers";
  return null;
}

export type FabricIdentity = { supplierId: number | null; catalogueVersionId: number | null; brandName: string | null; catalogueName: string | null; quality: string | null; code: string };

/**
 * The identity of a fabric: supplier + catalogue + quality + code. The same code under another quality (or catalogue,
 * or supplier) is a DIFFERENT fabric — it is never merged merely because the codes match.
 */
export function fabricIdentityKey(f: FabricIdentity): string {
  const n = (s: string | null) => (s ?? "").trim().toLowerCase();
  return [f.supplierId ?? "-", f.catalogueVersionId ?? "-", n(f.brandName), n(f.catalogueName), n(f.quality), n(f.code)].join("|");
}
export const sameFabric = (a: FabricIdentity, b: FabricIdentity) => fabricIdentityKey(a) === fabricIdentityKey(b);

export type CatalogueRef = { versionId: number; supplierId: number | null; brandName: string | null; catalogueName: string | null; supplierAssignment: string; sourcePdf: string };
export type ItemRef = { printedIdentifier: string | null; collectionName: string | null };

/** The identity a request takes from the catalogue swatch it was chosen from — decided on the server, never sent by the browser. */
export function identityFromCatalogue(v: CatalogueRef, item: ItemRef) {
  return {
    supplierId: v.supplierAssignment === "assigned" ? v.supplierId : null,
    catalogueVersionId: v.versionId,
    brandName: v.brandName,
    catalogueName: v.catalogueName ?? v.sourcePdf.replace(/\.pdf$/i, ""),
    quality: item.collectionName,
    code: (item.printedIdentifier ?? "").trim(),
  };
}

/**
 * The ONLY extra text a supplier purchase order may carry: a fixed list of instructions, chosen by code. Free text is never printed on a PO
 * (it can leak customer names, prices or internal remarks to the supplier). Unknown codes are refused.
 */
export const PO_INSTRUCTIONS = [
  { code: "same_batch", text: "Please supply all metres of one shade from the same dye lot / batch." },
  { code: "pack_per_shade", text: "Please pack and label each shade separately with its fabric code." },
  { code: "confirm_dispatch", text: "Please confirm the dispatch date by WhatsApp before sending." },
  { code: "invoice_with_goods", text: "Please send the invoice / delivery challan with the goods." },
] as const;
export type PoInstructionCode = (typeof PO_INSTRUCTIONS)[number]["code"];
export const PO_INSTRUCTION_CODES = PO_INSTRUCTIONS.map((i) => i.code) as [PoInstructionCode, ...PoInstructionCode[]];
export const instructionText = (codes: readonly string[] | null | undefined): string[] => (codes ?? []).flatMap((c) => { const t: string | undefined = PO_INSTRUCTIONS.find((i) => i.code === c)?.text; return t ? [t] : []; });

/** Minimum length of a reason (cancellation, change of an ordered quantity, short / over receipt): a real sentence, not a dot. */
export const REASON_MIN = 5;
export const reasonProblem = (r: string | null | undefined, what = "Write why") => ((r ?? "").trim().length < REASON_MIN ? `${what} (at least ${REASON_MIN} characters)` : null);

/**
 * The fields that must never reach a user without the "prices" permission — not in a page, a prop, an API response or a server-action result.
 * Used by the redaction of every procurement query (and by the tests, which look for these values in the raw HTML).
 */
export const RATE_KEYS = ["supplierRate", "sellingRate", "approvedRate", "rate", "amount", "total", "margin"] as const;

/**
 * Free-text fields typed by people (notes, reasons, supplier evidence, the owner's words). They may contain prices or margins, so — like the rate fields —
 * they are removed on the SERVER from every procurement query result for users without the "prices" permission. UI warnings are only an extra safeguard.
 * (System-generated impact / flag texts carry no free text and stay visible.)
 */
export const TEXT_KEYS = ["note", "reason", "customerApprovalNote", "cancelledReason", "receiptNote", "supplierEvidence", "ownerNote", "noMoqEvidence"] as const;

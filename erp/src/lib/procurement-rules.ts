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

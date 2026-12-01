import test from "node:test";
import assert from "node:assert/strict";
import { poSupplierProblem, fabricIdentityKey, sameFabric, identityFromCatalogue } from "../../src/lib/procurement-rules";

test("PO supplier: requests of different supplier IDs are refused", () => {
  assert.match(poSupplierProblem([{ reqNo: "PR-1", supplierId: 35 }, { reqNo: "PR-2", supplierId: 36 }])!, /different suppliers/);
});
test("PO supplier: the same supplier ID is accepted (catalogues / brands may differ)", () => {
  assert.equal(poSupplierProblem([{ reqNo: "PR-1", supplierId: 35 }, { reqNo: "PR-2", supplierId: 35 }]), null);
});
test("PO supplier: a request with no supplier cannot be ordered", () => {
  assert.match(poSupplierProblem([{ reqNo: "PR-1", supplierId: 35 }, { reqNo: "PR-9", supplierId: null }])!, /PR-9: supplier not assigned/);
});
test("PO supplier: comparison is by ID — nothing about names is even available to it", () => {
  // the rule takes only { reqNo, supplierId }: two spellings of one supplier cannot split a PO and two suppliers with the same name cannot merge one
  assert.equal(poSupplierProblem([{ reqNo: "a", supplierId: 1 }, { reqNo: "b", supplierId: 1 }]), null);
});

const base = { supplierId: 36, catalogueVersionId: 7, brandName: "Qmax World", catalogueName: "Corporate Culture", quality: "CHEMISTRY", code: "001" };
test("fabric identity: the same code under a different quality is a different fabric", () => {
  assert.equal(sameFabric(base, { ...base, quality: "IMPRESSIVE" }), false);
});
test("fabric identity: different catalogue, brand or supplier is a different fabric", () => {
  assert.equal(sameFabric(base, { ...base, catalogueVersionId: 8 }), false);
  assert.equal(sameFabric(base, { ...base, catalogueName: "Uniform Bazaar" }), false);
  assert.equal(sameFabric(base, { ...base, supplierId: 35 }), false);
});
test("fabric identity: the same supplier + catalogue + quality + code is the same fabric (case / spaces ignored)", () => {
  assert.equal(sameFabric(base, { ...base, quality: " chemistry ", code: "001" }), true);
  assert.equal(fabricIdentityKey(base), fabricIdentityKey({ ...base }));
});

const ver = { versionId: 7, supplierId: 36, brandName: "Qmax World", catalogueName: "Corporate Culture", supplierAssignment: "assigned", sourcePdf: "Corporate Culture.pdf" };
test("identity from a catalogue swatch: supplier, brand, catalogue, quality and code come from the catalogue", () => {
  const i = identityFromCatalogue(ver, { printedIdentifier: " 001 ", collectionName: "CHEMISTRY" });
  assert.deepEqual(i, { supplierId: 36, catalogueVersionId: 7, brandName: "Qmax World", catalogueName: "Corporate Culture", quality: "CHEMISTRY", code: "001" });
});
test("identity from an unassigned / pending catalogue has NO supplier", () => {
  assert.equal(identityFromCatalogue({ ...ver, supplierAssignment: "pending_identification", supplierId: null }, { printedIdentifier: "A1", collectionName: null }).supplierId, null);
  assert.equal(identityFromCatalogue({ ...ver, supplierAssignment: "unassigned" }, { printedIdentifier: "A1", collectionName: null }).supplierId, null);
});
test("identity: catalogue name falls back to the PDF name", () => {
  assert.equal(identityFromCatalogue({ ...ver, catalogueName: null }, { printedIdentifier: "A1", collectionName: null }).catalogueName, "Corporate Culture");
});

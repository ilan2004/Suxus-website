import test from "node:test";
import assert from "node:assert/strict";
import { SUPPLIER_MASTERS, mapCatalogue, NO_SUPPLIER } from "../../src/lib/supplier-map";

const OLD = ["MINI EXPRESS 12-08-26 10.20.pdf", "MINI HUB.pdf", "MINI HUB (1).pdf", "FAST TRACK SCHOOL UNIFORM.pdf", "999 GWALIOR  COLOUR PALLET SHREE UNIFORM.pdf", "INOX DARSHAN VALJI.pdf", "DORIAN GREY DARSHAN VALJI.pdf", "MUKESH UNIFORMS.pdf", "MUKESH UNIFORMS-2.pdf", "SPARSH FAB.pdf", "Shree Supremo Matty.pdf"];
const NEW = ["FORD PLUS 36.pdf", "ORCHID PLUS 58.pdf", "HOTSPUN 36.pdf", "Feelz 36.pdf", "Qmax Suitings.pdf", "Qmax Uniform Bazaar Checks.pdf", "Corporate Culture.pdf", "Wocky Tocky VISTARA gsm125.pdf", "Wocky Tocky LYCRA.pdf", "Sangam Starline Suitings.pdf", "Beavor Shirting & Suiting.pdf", "Beovar 1.pdf", "Sagar Suitings.pdf", "Birla Valji Premier.pdf"];

test("two master suppliers with fixed codes and exact names", () => {
  assert.deepEqual(SUPPLIER_MASTERS.map((m) => m.code), ["SHREE-ERODE", "AMCOR-MANJERI"]);
  assert.deepEqual(SUPPLIER_MASTERS.map((m) => m.name), ["Shree Uniforms, Erode", "AMCOR, Manjeri"]);
});

test("every OLD catalogue → Shree Uniforms, Erode (assigned)", () => {
  for (const n of OLD) { const m = mapCatalogue(n); assert.ok(m, n); assert.equal(m!.supplier, "SHREE-ERODE", n); assert.equal(m!.assignment, "assigned", n); }
});

test("every NEW catalogue → AMCOR, Manjeri (assigned)", () => {
  for (const n of NEW) { const m = mapCatalogue(n); assert.ok(m, n); assert.equal(m!.supplier, "AMCOR-MANJERI", n); assert.equal(m!.assignment, "assigned", n); }
});

test("Birla × Valji Premier is NEW (AMCOR) although 'Valji' also appears in the old Darshan Valji names", () => {
  assert.equal(mapCatalogue("Birla Valji Premier.pdf")!.supplier, "AMCOR-MANJERI");
  assert.equal(mapCatalogue("INOX DARSHAN VALJI.pdf")!.supplier, "SHREE-ERODE");
});

test("Accord → no supplier, pending identification (never guessed)", () => {
  const m = mapCatalogue("Accord Suitings.pdf")!;
  assert.equal(m.supplier, null);
  assert.equal(m.assignment, "pending_identification");
});

test("a catalogue in no approved list is NOT mapped (stays unassigned)", () => {
  assert.equal(mapCatalogue("random vendor.pdf"), null);
});

test("brand identity is separate from supplier identity", () => {
  for (const n of [...OLD, ...NEW]) {
    const m = mapCatalogue(n)!;
    assert.ok(m.brand.length > 0, n);
    assert.ok(!/AMCOR|Manjeri/i.test(m.brand), `brand of ${n} must never be the supplier`);
  }
  assert.equal(mapCatalogue("INOX DARSHAN VALJI.pdf")!.brand, "Darshan Valji"); // brand ≠ supplier (Shree)
  assert.equal(mapCatalogue("Qmax Suitings.pdf")!.brand, "Qmax World");        // brand ≠ supplier (AMCOR)
});

test("the 'no supplier' text is fixed", () => assert.equal(NO_SUPPLIER, "Supplier not assigned"));

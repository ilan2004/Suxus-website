import test from "node:test";
import assert from "node:assert/strict";
import { groupOf, groupLinkProblem, poGroupProblem, resolveRule, evaluateUnits, poMoqCheck, unitKeyOf, type MoqRule, type MoqLine } from "../../src/lib/moq";

const AM = 36, SH = 35;
const rule = (o: Partial<MoqRule> & { id: number }): MoqRule => ({ supplierId: AM, scope: "quality", brandName: null, catalogueVersionId: 7, quality: "CHEMISTRY", fabricCode: null, basis: "per_quality", minMetres: 50, active: true, ...o });
const line = (o: Partial<MoqLine>): MoqLine => ({ requestId: null, supplierId: AM, groupKey: "bulk:1", groupKind: "bulk", catalogueVersionId: 7, brandName: "Qmax World", catalogueName: "Corporate Culture", quality: "CHEMISTRY", code: "001", metres: 10, ...o });
const R = [rule({ id: 1 })];

test("groups: a Bulk Order is its own group; individual orders are not bulk", () => {
  assert.deepEqual(groupOf({ bulkOrderId: 12 }), { kind: "bulk", key: "bulk:12" });
  assert.deepEqual(groupOf({ orderId: 5 }), { kind: "order", key: "order:5" });
  assert.deepEqual(groupOf({ webOrderId: 9 }), { kind: "web", key: "web:9" });
  assert.deepEqual(groupOf({}), { kind: "solo", key: null });
  assert.match(groupLinkProblem({ bulkOrderId: 1, orderId: 2 })!, /one order only/);
});

test("School A 60 m + School B 30 m, same supplier, quality and shade, MOQ 50: A met, B 20 m short — never 90 m", () => {
  const u = evaluateUnits(R, [line({ groupKey: "bulk:1", metres: 60 }), line({ groupKey: "bulk:2", metres: 30 })]);
  assert.equal(u.length, 2);
  const a = u.find((x) => x.groupKey === "bulk:1")!, b = u.find((x) => x.groupKey === "bulk:2")!;
  assert.equal(a.status, "met"); assert.equal(a.metres, 60);
  assert.equal(b.status, "short"); assert.equal(b.metres, 30); assert.equal(b.shortBy, 20);
  assert.ok(u.every((x) => x.metres !== 90));
});

test("two Bulk Orders of the SAME school are two groups: never added together", () => {
  // group keys are per Bulk Order id — the school's name plays no part
  const u = evaluateUnits(R, [line({ groupKey: "bulk:10", metres: 30 }), line({ groupKey: "bulk:11", metres: 30 })]);
  assert.equal(u.length, 2);
  assert.ok(u.every((x) => x.status === "short" && x.shortBy === 20 && x.metres === 30));
});

test("within one group, metres are added up (per quality: all shades together)", () => {
  const u = evaluateUnits(R, [line({ code: "001", metres: 30 }), line({ code: "002", metres: 25 }), line({ code: "003", quality: "IMPRESSIVE", metres: 99 })]);
  const chem = u.find((x) => x.label.startsWith("CHEMISTRY"))!;
  assert.equal(chem.metres, 55); assert.equal(chem.status, "met");
  assert.equal(u.find((x) => x.label.startsWith("IMPRESSIVE"))!.status, "not_set"); // another quality: no rule for it
});

test("per shade: each code on its own", () => {
  const rules = [rule({ id: 2, basis: "per_shade", minMetres: 20 })];
  const u = evaluateUnits(rules, [line({ code: "001", metres: 25 }), line({ code: "002", metres: 15 })]);
  assert.equal(u.find((x) => x.label.includes("001"))!.status, "met");
  const b = u.find((x) => x.label.includes("002"))!;
  assert.equal(b.status, "short"); assert.equal(b.shortBy, 5);
});

test("most specific rule wins: code > quality > catalogue > brand > supplier", () => {
  const rules = [
    rule({ id: 1, scope: "supplier", catalogueVersionId: null, quality: null, minMetres: 100 }),
    rule({ id: 2, scope: "brand", brandName: "Qmax World", catalogueVersionId: null, quality: null, minMetres: 90 }),
    rule({ id: 3, scope: "catalogue", quality: null, minMetres: 80 }),
    rule({ id: 4, scope: "quality", minMetres: 70 }),
    rule({ id: 5, scope: "code", fabricCode: "001", basis: "per_shade", minMetres: 60 }),
  ];
  const l = line({});
  assert.equal(resolveRule(rules, l)!.id, 5);
  assert.equal(resolveRule(rules.slice(0, 4), l)!.id, 4);
  assert.equal(resolveRule(rules.slice(0, 3), l)!.id, 3);
  assert.equal(resolveRule(rules.slice(0, 2), l)!.id, 2);
  assert.equal(resolveRule(rules.slice(0, 1), l)!.id, 1);
  assert.equal(resolveRule([], l), null);
});

test("a rule of another supplier never applies (supplier ID)", () => {
  assert.equal(resolveRule(R, line({ supplierId: SH })), null);
});
test("inactive rules are ignored", () => assert.equal(resolveRule([rule({ id: 1, active: false })], line({})), null));

test("MOQ Not Set when no rule exists: reported, never invented, not a block", () => {
  const c = poMoqCheck([], [line({ metres: 5 })], []);
  assert.equal(c.notSet.length, 1); assert.equal(c.notSet[0].moq, null); assert.equal(c.ok, true);
});

test("individual orders (order / web / solo) are not forced into MOQ", () => {
  for (const [kind, key] of [["order", "order:5"], ["web", "web:2"], ["solo", "solo:9"]] as const) {
    const c = poMoqCheck(R, [line({ groupKind: kind, groupKey: key, metres: 1 })], []);
    assert.equal(c.ok, true, kind); assert.equal(c.notApplicable.length, 1, kind); assert.equal(c.blocked.length, 0, kind);
  }
});

test("below MOQ is blocked by default", () => {
  const c = poMoqCheck(R, [line({ metres: 30 })], []);
  assert.equal(c.ok, false); assert.equal(c.blocked[0].shortBy, 20);
});

const unit = unitKeyOf("per_quality", line({}));
const ex = (o: object) => ({ groupKey: "bulk:1", supplierId: AM, unitKey: unit, agreedMetres: 30, status: "approved", ...o });
test("exception needs BOTH the supplier's agreement and the owner's approval", () => {
  assert.equal(poMoqCheck(R, [line({ metres: 30 })], []).ok, false);                                   // neither
  const only = poMoqCheck(R, [line({ metres: 30 })], [ex({ status: "agreement_recorded" })]);          // supplier only
  assert.equal(only.ok, false); assert.equal(only.awaitingOwner.length, 1);
  assert.equal(poMoqCheck(R, [line({ metres: 30 })], [ex({ status: "rejected" })]).ok, false);         // owner said no
  const both = poMoqCheck(R, [line({ metres: 30 })], [ex({ status: "approved" })]);                    // both
  assert.equal(both.ok, true); assert.equal(both.covered.length, 1);
});
test("an exception covers only the agreed quantity and only its own group / supplier / unit", () => {
  assert.equal(poMoqCheck(R, [line({ metres: 20 })], [ex({})]).ok, false);                              // less than agreed
  assert.equal(poMoqCheck(R, [line({ groupKey: "bulk:2", metres: 30 })], [ex({})]).ok, false);          // another school's order
  assert.equal(poMoqCheck(R, [line({ metres: 30 })], [ex({ supplierId: SH })]).ok, false);              // another supplier
  assert.equal(poMoqCheck(R, [line({ metres: 30 })], [ex({ unitKey: "other" })]).ok, false);            // another unit
});

test("a purchase order mixing groups is refused (no override)", () => {
  assert.match(poGroupProblem([{ reqNo: "PR-1", groupKey: "bulk:1" }, { reqNo: "PR-2", groupKey: "bulk:2" }])!, /different schools/);
  assert.match(poGroupProblem([{ reqNo: "PR-1", groupKey: "bulk:1" }, { reqNo: "PR-2", groupKey: "order:7" }])!, /cannot be combined/);
  assert.equal(poGroupProblem([{ reqNo: "PR-1", groupKey: "bulk:1" }, { reqNo: "PR-2", groupKey: "bulk:1" }]), null);
});

test("even if lines of two groups were passed together, metres never cross groups", () => {
  const c = poMoqCheck(R, [line({ groupKey: "bulk:1", metres: 40 }), line({ groupKey: "bulk:2", metres: 40 })], []);
  assert.equal(c.blocked.length, 2); assert.ok(c.blocked.every((u) => u.metres === 40));
});

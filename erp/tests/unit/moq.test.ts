import test from "node:test";
import assert from "node:assert/strict";
import { groupOf, groupLinkProblem, poGroupProblem, resolveRule, evaluateUnits, poMoqCheck, cancelGuard, committedMetres, unitKeyOf, type MoqRule, type MoqLine } from "../../src/lib/moq";

const AM = 36, SH = 35;
const rule = (o: Partial<MoqRule> & { id: number }): MoqRule => ({ supplierId: AM, scope: "quality", brandName: null, catalogueVersionId: 7, quality: "CHEMISTRY", fabricCode: null, basis: "per_quality", minMetres: 50, noMoq: false, active: true, ...o });
let seq = 0;
const line = (o: Partial<MoqLine>): MoqLine => ({ requestId: ++seq, supplierId: AM, groupKey: "bulk:1", groupKind: "bulk", catalogueVersionId: 7, brandName: "Qmax World", catalogueName: "Corporate Culture", quality: "CHEMISTRY", code: "001", metres: 10, ...o });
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

test("MOQ Not Set (no rule) now BLOCKS the purchase order of a school Bulk Order group", () => {
  const l = line({ metres: 5 });
  const c = poMoqCheck([], [l], [l.requestId!], []);
  assert.equal(c.notSet.length, 1); assert.equal(c.notSet[0].moq, null); assert.equal(c.ok, false); assert.equal(c.blocked.length, 1);
});

test("individual orders (order / web / solo) are never blocked by MOQ — not even with no rule", () => {
  for (const [kind, key] of [["order", "order:5"], ["web", "web:2"], ["solo", "solo:9"]] as const) {
    for (const rules of [R, []]) {
      const l = line({ groupKind: kind, groupKey: key, metres: 1 });
      const c = poMoqCheck(rules, [l], [l.requestId!], []);
      assert.equal(c.ok, true, kind); assert.equal(c.notApplicable.length, 1, kind); assert.equal(c.blocked.length, 0, kind);
    }
  }
});

test("below MOQ is blocked by default", () => {
  const l = line({ metres: 30 });
  const c = poMoqCheck(R, [l], [l.requestId!], []);
  assert.equal(c.ok, false); assert.equal(c.blocked[0].shortBy, 20);
});

test("MOQ is judged on the TOTAL committed quantity, not on one PO: 30 m already ordered + 30 m now = 60 m ≥ 50", () => {
  const a = line({ metres: 30, onPo: true }), b = line({ metres: 30 });
  const c = poMoqCheck(R, [a, b], [b.requestId!], []);
  assert.equal(c.ok, true); assert.equal(c.met[0].metres, 60);
});
test("splitting a 30 m need into 15 + 15 can never bypass a 50 m MOQ", () => {
  const a = line({ metres: 15 }), b = line({ metres: 15 });
  assert.equal(poMoqCheck(R, [a, b], [a.requestId!], []).ok, false);
  assert.equal(poMoqCheck(R, [a, b], [b.requestId!], []).ok, false);
  assert.equal(poMoqCheck(R, [a, b], [a.requestId!, b.requestId!], []).ok, false);
});
test("a unit the PO does not touch is not judged", () => {
  const a = line({ code: "001", metres: 60 }), other = line({ quality: "IMPRESSIVE", metres: 5 });
  assert.equal(poMoqCheck(R, [a, other], [a.requestId!], []).ok, true);
});

test("committedMetres: only supplier-confirmed AND customer-approved count, at the LOWER quantity", () => {
  const base = { cancelled: false, status: "available", customerApproved: true, metres: 40, availableMtr: 40, poLineMetres: null };
  assert.equal(committedMetres(base), 40);
  assert.equal(committedMetres({ ...base, status: "partial", availableMtr: 25 }), 25);       // supplier less than asked
  assert.equal(committedMetres({ ...base, availableMtr: 100 }), 40);                           // asked less than supplier has
  assert.equal(committedMetres({ ...base, status: "pending" }), 0);                            // unanswered
  assert.equal(committedMetres({ ...base, status: "not_available" }), 0);                      // not available
  assert.equal(committedMetres({ ...base, customerApproved: false }), 0);                      // approval pending
  assert.equal(committedMetres({ ...base, cancelled: true }), 0);                              // cancelled
  assert.equal(committedMetres({ ...base, poLineMetres: 30 }), 30);                            // on a live PO: PO quantity
  assert.equal(committedMetres({ ...base, cancelled: true, poLineMetres: 30 }), 0);
});

test("No MOQ required (owner-recorded supplier confirmation): not blocked, no minimum", () => {
  const rules = [rule({ id: 9, minMetres: null, noMoq: true })];
  const l = line({ metres: 3 });
  const c = poMoqCheck(rules, [l], [l.requestId!], []);
  assert.equal(c.ok, true); assert.equal(c.noMoq.length, 1); assert.equal(c.noMoq[0].moq, null);
});

const unit = unitKeyOf("per_quality", line({}));
const ex = (o: object) => ({ groupKey: "bulk:1", supplierId: AM, unitKey: unit, agreedMetres: 30, status: "approved", ...o });
test("exception needs BOTH the supplier's agreement and the owner's approval", () => {
  const l = line({ metres: 30 }), id = [l.requestId!];
  assert.equal(poMoqCheck(R, [l], id, []).ok, false);                                   // neither
  const only = poMoqCheck(R, [l], id, [ex({ status: "agreement_recorded" })]);          // supplier only
  assert.equal(only.ok, false); assert.equal(only.awaitingOwner.length, 1);
  assert.equal(poMoqCheck(R, [l], id, [ex({ status: "rejected" })]).ok, false);         // owner said no
  const both = poMoqCheck(R, [l], id, [ex({ status: "approved" })]);                    // both
  assert.equal(both.ok, true); assert.equal(both.covered.length, 1);
});
test("an exception covers only the agreed quantity and only its own group / supplier / unit", () => {
  const l = (o: Partial<MoqLine>) => { const x = line(o); return [[x], [x.requestId!]] as [MoqLine[], number[]]; };
  let [ls, ids] = l({ metres: 20 }); assert.equal(poMoqCheck(R, ls, ids, [ex({})]).ok, false);                       // less than agreed
  [ls, ids] = l({ groupKey: "bulk:2", metres: 30 }); assert.equal(poMoqCheck(R, ls, ids, [ex({})]).ok, false);       // another school's order
  [ls, ids] = l({ metres: 30 }); assert.equal(poMoqCheck(R, ls, ids, [ex({ supplierId: SH })]).ok, false);           // another supplier
  assert.equal(poMoqCheck(R, ls, ids, [ex({ unitKey: "other" })]).ok, false);                                        // another unit
});

test("cancellation guard: cancelling after a PO exists, dropping the total below MOQ, is blocked; allowed when still ≥ MOQ or covered by an exception", () => {
  const po = line({ metres: 30, onPo: true }), other = line({ metres: 30 });
  const before = [po, other];
  const after = [po, { ...other, metres: 0 }];
  const g = cancelGuard(R, before, after, []);
  assert.equal(g.ok, false); assert.equal(g.blocked[0].metres, 30);
  assert.equal(cancelGuard(R, before, after, [ex({ agreedMetres: 30 })]).ok, true);                  // owner-approved exception
  assert.equal(cancelGuard(R, before, after, [ex({ agreedMetres: 30, status: "agreement_recorded" })]).ok, false);
  // no PO in the unit yet: nothing to protect
  assert.equal(cancelGuard(R, [{ ...po, onPo: false }, other], [{ ...po, onPo: false }, { ...other, metres: 0 }], []).ok, true);
  // still above MOQ after the cancellation
  const big = line({ metres: 60, onPo: true });
  assert.equal(cancelGuard(R, [big, other], [big, { ...other, metres: 0 }], []).ok, true);
  // a unit that was already short and did not go down is not this cancellation's doing
  const small = line({ metres: 10, onPo: true });
  assert.equal(cancelGuard(R, [small], [small], []).ok, true);
});

test("a purchase order mixing groups is refused (no override)", () => {
  assert.match(poGroupProblem([{ reqNo: "PR-1", groupKey: "bulk:1" }, { reqNo: "PR-2", groupKey: "bulk:2" }])!, /different schools/);
  assert.match(poGroupProblem([{ reqNo: "PR-1", groupKey: "bulk:1" }, { reqNo: "PR-2", groupKey: "order:7" }])!, /cannot be combined/);
  assert.equal(poGroupProblem([{ reqNo: "PR-1", groupKey: "bulk:1" }, { reqNo: "PR-2", groupKey: "bulk:1" }]), null);
});

test("lines of two groups are never added together (different Bulk Orders, even of one school)", () => {
  const a = line({ groupKey: "bulk:1", metres: 40 }), b = line({ groupKey: "bulk:2", metres: 40 });
  const c = poMoqCheck(R, [a, b], [a.requestId!, b.requestId!], []);
  assert.equal(c.blocked.length, 2); assert.ok(c.blocked.every((u) => u.metres === 40));
});

test("committedMetres uses the customer's APPROVED quantity (snapshot), capped by the supplier's latest confirmation", () => {
  const base = { cancelled: false, status: "available", customerApproved: true, metres: 100, availableMtr: 100, poLineMetres: null };
  assert.equal(committedMetres({ ...base, approvedMetres: 60 }), 60);                         // customer approved 60 of the 100 asked
  assert.equal(committedMetres({ ...base, approvedMetres: 60, availableMtr: 40 }), 40);       // supplier later cut to 40: only 40 counts
  assert.equal(committedMetres({ ...base, approvedMetres: 60, availableMtr: 0 }), 0);
  assert.equal(committedMetres({ ...base, approvedMetres: 60, poLineMetres: 50 }), 50);       // on a PO: the PO quantity
  assert.equal(committedMetres({ ...base, approvedMetres: null }), 100);                       // legacy (no snapshot): the asked quantity
});

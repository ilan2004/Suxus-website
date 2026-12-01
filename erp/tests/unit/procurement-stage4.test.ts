import test from "node:test";
import assert from "node:assert/strict";
import { PO_INSTRUCTIONS, PO_INSTRUCTION_CODES, instructionText, reasonProblem, RATE_KEYS, REASON_MIN } from "../../src/lib/procurement-rules";

test("a supplier PO carries only fixed, coded instructions — unknown codes print nothing", () => {
  assert.equal(PO_INSTRUCTIONS.length, PO_INSTRUCTION_CODES.length);
  assert.deepEqual(instructionText(["same_batch"]), [PO_INSTRUCTIONS[0].text]);
  assert.deepEqual(instructionText(["<script>alert(1)</script>", "Rahul school note"]), []);
  assert.deepEqual(instructionText(null), []);
  // no instruction text mentions a customer, a school or a price
  for (const i of PO_INSTRUCTIONS) assert.ok(!/customer|school|₹|\brate\b|\bprice/i.test(i.text), i.code);
});

test("a reason must be a real sentence", () => {
  assert.ok(reasonProblem("") && reasonProblem("   ") && reasonProblem("x") && reasonProblem("no"));
  assert.equal(reasonProblem("a".repeat(REASON_MIN)), null);
  assert.match(reasonProblem("", "Write why it is cancelled")!, /Write why it is cancelled/);
});

test("rate fields that unauthorised users must never receive", () => {
  for (const k of ["supplierRate", "sellingRate", "approvedRate", "rate", "amount", "total"]) assert.ok((RATE_KEYS as readonly string[]).includes(k), k);
});

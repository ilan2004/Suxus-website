/**
 * Procurement groups and MOQ — pure rules (no database), used by the server actions and exercised directly by the tests.
 *
 * GROUPS. Every procurement request belongs to exactly one group, fixed when it is made:
 *   bulk:<Bulk Order id>   a school's Bulk Order (each Bulk Order is its own group — even two orders of the same school)
 *   order:<id> · web:<id>  an ordinary individual tailoring order / website order
 *   solo:<request id>      linked to nothing: it stands alone
 * Quantities of different groups are NEVER combined: not to reach an MOQ, and not on one purchase order.
 *
 * MOQ. The supplier's real minimum order, entered as rules by the owner (nothing is hard-coded, nothing is invented — no rule = "MOQ Not Set").
 * A rule's scope says what it covers (supplier < brand < catalogue < quality < code: the most specific rule wins); its basis says how metres
 * are added up — per_shade (each code on its own) or per_quality (all shades of that quality together) — always INSIDE one group.
 * Only a bulk group has an MOQ; individual orders are never forced into bulk-uniform MOQ rules.
 *
 * COMMITTED QUANTITY (Stage 3). MOQ is checked against the group's TOTAL committed requirement for the unit (Bulk Order × supplier × shade, or
 * × quality) — never against one purchase order alone, so splitting a Bulk Order into several POs can neither pass nor bypass an MOQ.
 * Only a quantity that is BOTH confirmed by the supplier (Available / Part) AND approved by the customer counts, at the LOWER of the two
 * quantities; unanswered requests, customer approval pending, Not Available, cancelled quantities and anything above the supplier's
 * confirmed availability are not counted. A quantity already on a live purchase order counts at its PO quantity.
 */
export type GroupKind = "bulk" | "order" | "web" | "solo";
export type Scope = "supplier" | "brand" | "catalogue" | "quality" | "code";
export type Basis = "per_shade" | "per_quality";

export const SCOPES: Scope[] = ["supplier", "brand", "catalogue", "quality", "code"];
const SPECIFICITY: Record<Scope, number> = { supplier: 0, brand: 1, catalogue: 2, quality: 3, code: 4 };

/** The group of a new request: a Bulk Order, else a stitching order, else a website order, else alone (solo — key completed with the request id). */
export function groupOf(l: { bulkOrderId?: number | null; orderId?: number | null; webOrderId?: number | null }): { kind: GroupKind; key: string | null } {
  if (l.bulkOrderId) return { kind: "bulk", key: `bulk:${l.bulkOrderId}` };
  if (l.orderId) return { kind: "order", key: `order:${l.orderId}` };
  if (l.webOrderId) return { kind: "web", key: `web:${l.webOrderId}` };
  return { kind: "solo", key: null };
}
/** A request is for ONE order: a Bulk Order excludes a stitching / website order. */
export const groupLinkProblem = (l: { bulkOrderId?: number | null; orderId?: number | null; webOrderId?: number | null }) =>
  [l.bulkOrderId, l.orderId, l.webOrderId].filter(Boolean).length > 1 ? "A request is for one order only — a school Bulk Order cannot also be a stitching or website order" : null;

/** Requests of different groups can never be on one purchase order — no owner override. */
export function poGroupProblem(rows: { reqNo: string; groupKey: string | null }[]): string | null {
  const keys = new Set(rows.map((r) => r.groupKey ?? `unknown:${r.reqNo}`));
  return keys.size > 1 ? "Orders from different schools / orders cannot be combined — one purchase order is for one supplier and one order group" : null;
}

/** noMoq = the supplier explicitly confirmed there is NO minimum (owner-recorded, with evidence) — different from "unknown" (no rule). minMetres is then null. */
export type MoqRule = { id: number; supplierId: number; scope: Scope; brandName: string | null; catalogueVersionId: number | null; quality: string | null; fabricCode: string | null; basis: Basis; minMetres: number | null; noMoq: boolean; active: boolean };
export type MoqLine = { onPo?: boolean; requestId: number | null; supplierId: number | null; groupKey: string | null; groupKind: string; catalogueVersionId: number | null; brandName: string | null; catalogueName: string | null; quality: string | null; code: string; metres: number };

const n = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

/**
 * The quantity of one request that COUNTS towards MOQ. Supplier-confirmed (available / partly available) AND customer-approved, at the lower
 * of the requested and the supplier-confirmed quantity; on a live purchase order it counts at the PO quantity. Everything else counts 0.
 */
export function committedMetres(r: { cancelled: boolean; status: string; customerApproved: boolean; metres: number; approvedMetres?: number | null; availableMtr: number | null; poLineMetres: number | null }): number {
  if (r.cancelled) return 0;
  if (r.poLineMetres != null) return r.poLineMetres;
  if ((r.status === "available" || r.status === "partial") && r.customerApproved) return Math.max(0, Math.min(r.approvedMetres ?? r.metres, r.availableMtr ?? Infinity));
  return 0;
}

export function ruleMatches(r: MoqRule, l: MoqLine): boolean {
  if (!r.active || r.supplierId !== l.supplierId) return false;
  switch (r.scope) {
    case "supplier": return true;
    case "brand": return !!r.brandName && n(r.brandName) === n(l.brandName);
    case "catalogue": return r.catalogueVersionId != null && r.catalogueVersionId === l.catalogueVersionId;
    case "quality": return r.catalogueVersionId != null && r.catalogueVersionId === l.catalogueVersionId && !!r.quality && n(r.quality) === n(l.quality);
    case "code": return r.catalogueVersionId != null && r.catalogueVersionId === l.catalogueVersionId && n(r.quality) === n(l.quality) && !!r.fabricCode && n(r.fabricCode) === n(l.code);
  }
}
/** The most specific matching rule (a tie goes to the newest); null = MOQ Not Set. */
export function resolveRule(rules: MoqRule[], l: MoqLine): MoqRule | null {
  const m = rules.filter((r) => ruleMatches(r, l));
  if (!m.length) return null;
  return m.sort((a, b) => SPECIFICITY[b.scope] - SPECIFICITY[a.scope] || b.id - a.id)[0];
}

/** The unit an MOQ is counted on — always inside ONE group. per_shade = one code; per_quality = all shades of that quality. */
export function unitKeyOf(basis: Basis, l: MoqLine): string {
  const cat = l.catalogueVersionId != null ? `v${l.catalogueVersionId}` : `b:${n(l.brandName)}/${n(l.catalogueName)}`;
  return [`g=${l.groupKey ?? "?"}`, `s=${l.supplierId ?? "-"}`, basis, cat, `q=${n(l.quality)}`, ...(basis === "per_shade" ? [`c=${n(l.code)}`] : [])].join("|");
}
export const unitLabelOf = (basis: Basis, l: MoqLine) => (basis === "per_shade" ? `${l.quality ? l.quality + " · " : ""}shade ${l.code}` : `${l.quality ?? l.catalogueName ?? "quality"} (all shades)`);

export type UnitStatus = {
  unitKey: string;
  label: string;
  groupKey: string | null;
  supplierId: number | null;
  ruleId: number | null;
  basis: Basis | null;
  moq: number | null;
  metres: number;
  /** met | short | not_set | not_applicable */
  status: "met" | "short" | "not_set" | "not_applicable" | "no_moq";
  shortBy: number;
  requestIds: number[];
  /** a live purchase order already exists in this unit */
  hasPo?: boolean;
};
const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * MOQ status of every unit among these lines. The lines are normally ONE group (a request's group demand, or the lines of one PO);
 * if several groups are passed they are still evaluated separately — the group is part of every unit, so metres never cross groups.
 */
export function evaluateUnits(rules: MoqRule[], lines: MoqLine[]): UnitStatus[] {
  const units = new Map<string, UnitStatus>();
  const onPoUnits = new Set<string>();
  for (const l of lines) {
    if (l.groupKind !== "bulk") {
      const key = `na|${l.groupKey ?? l.requestId}`;
      const u = units.get(key) ?? { unitKey: key, label: "Individual order", groupKey: l.groupKey, supplierId: l.supplierId, ruleId: null, basis: null, moq: null, metres: 0, status: "not_applicable" as const, shortBy: 0, requestIds: [] };
      u.metres = r2(u.metres + l.metres); if (l.requestId != null) u.requestIds.push(l.requestId);
      units.set(key, u); continue;
    }
    const rule = resolveRule(rules, l);
    const basis: Basis = rule?.basis ?? "per_shade";
    const key = rule ? `${unitKeyOf(basis, l)}|r${rule.id}` : `${unitKeyOf("per_shade", l)}|none`;
    const u = units.get(key) ?? { unitKey: unitKeyOf(basis, l), label: unitLabelOf(basis, l), groupKey: l.groupKey, supplierId: l.supplierId, ruleId: rule?.id ?? null, basis: rule ? basis : null, moq: rule?.noMoq ? null : (rule?.minMetres ?? null), metres: 0, status: (rule?.noMoq ? "no_moq" : "not_set") as UnitStatus["status"], shortBy: 0, requestIds: [] };
    u.metres = r2(u.metres + l.metres); if (l.requestId != null) u.requestIds.push(l.requestId);
    if (l.onPo) onPoUnits.add(key);
    units.set(key, u);
  }
  for (const [key, u] of units) {
    u.hasPo = onPoUnits.has(key);
    if (u.status === "not_applicable" || u.status === "no_moq" || u.moq == null) continue;
    u.shortBy = r2(Math.max(0, u.moq - u.metres));
    u.status = u.shortBy > 0 ? "short" : "met";
  }
  return [...units.values()];
}

export type MoqException = { groupKey: string; supplierId: number; unitKey: string; agreedMetres: number; status: string };
export type PoMoqCheck = { ok: boolean; blocked: UnitStatus[]; awaitingOwner: UnitStatus[]; covered: UnitStatus[]; notSet: UnitStatus[]; met: UnitStatus[]; noMoq: UnitStatus[]; notApplicable: UnitStatus[] };

export const coveredBy = (u: UnitStatus, ex: MoqException[]) => ex.find((e) => e.groupKey === u.groupKey && e.supplierId === u.supplierId && e.unitKey === u.unitKey && e.status === "approved" && u.metres >= e.agreedMetres);
const waiting = (u: UnitStatus, ex: MoqException[]) => ex.some((e) => e.groupKey === u.groupKey && e.supplierId === u.supplierId && e.unitKey === u.unitKey && e.status === "agreement_recorded");

/**
 * Can a purchase order be placed? `groupLines` = the group's COMMITTED lines for this supplier (everything already on live POs, everything else
 * supplier-confirmed AND customer-approved, and this PO's lines at their PO quantity); `poRequestIds` = the requests on this PO.
 * Only the units this PO touches are judged, each against the unit's TOTAL committed quantity — never against this PO alone.
 *   - below MOQ                      → BLOCKED, unless an exception has BOTH the supplier's recorded agreement AND the owner's approval
 *   - MOQ Not Set (no applicable rule) → BLOCKED (school Bulk Order groups); the owner records the supplier's MOQ, or that the supplier confirmed "No MOQ required"
 *   - individual orders              → never blocked by MOQ
 */
export function poMoqCheck(rules: MoqRule[], groupLines: MoqLine[], poRequestIds: number[], exceptions: MoqException[]): PoMoqCheck {
  const out: PoMoqCheck = { ok: true, blocked: [], awaitingOwner: [], covered: [], notSet: [], met: [], noMoq: [], notApplicable: [] };
  for (const u of evaluateUnits(rules, groupLines)) {
    if (!u.requestIds.some((id) => poRequestIds.includes(id))) continue;
    if (u.status === "not_applicable") out.notApplicable.push(u);
    else if (u.status === "no_moq") out.noMoq.push(u);
    else if (u.status === "met") out.met.push(u);
    else if (u.status === "not_set") { out.notSet.push(u); out.blocked.push(u); }
    else if (coveredBy(u, exceptions)) out.covered.push(u);
    else { if (waiting(u, exceptions)) out.awaitingOwner.push(u); out.blocked.push(u); }
  }
  out.ok = out.blocked.length === 0;
  return out;
}

/**
 * Cancellation guard. `before` / `after` = the group's committed lines before and after a cancellation (or taking back a customer's approval).
 * If the change would reduce a unit's committed total below its MOQ WHILE a purchase order exists in that unit, it is BLOCKED — unless the
 * unit is covered by an approved exception (supplier's agreement + owner's approval). Prevents "order first, cancel the rest" from bypassing MOQ.
 */
export function cancelGuard(rules: MoqRule[], before: MoqLine[], after: MoqLine[], exceptions: MoqException[]): { ok: boolean; blocked: UnitStatus[] } {
  const was = new Map(evaluateUnits(rules, before).map((u) => [u.unitKey, u]));
  const blocked = evaluateUnits(rules, after).filter((u) => u.status === "short" && u.hasPo && (was.get(u.unitKey)?.metres ?? 0) > u.metres && !coveredBy(u, exceptions));
  return { ok: blocked.length === 0, blocked };
}

export const moqText = (u: UnitStatus) =>
  u.status === "not_applicable" ? "Individual order — MOQ not applicable"
  : u.status === "not_set" ? "MOQ Not Set — purchase order blocked until the owner records the supplier's MOQ (or that the supplier confirmed no MOQ)"
  : u.status === "no_moq" ? "No MOQ required (supplier confirmed)"
  : u.status === "met" ? `MOQ met — ${u.metres} m committed of ${u.moq} m`
  : `Below MOQ — ${u.shortBy} m short (${u.metres} m committed of ${u.moq} m)`;

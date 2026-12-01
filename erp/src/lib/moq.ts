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

export type MoqRule = { id: number; supplierId: number; scope: Scope; brandName: string | null; catalogueVersionId: number | null; quality: string | null; fabricCode: string | null; basis: Basis; minMetres: number; active: boolean };
export type MoqLine = { requestId: number | null; supplierId: number | null; groupKey: string | null; groupKind: string; catalogueVersionId: number | null; brandName: string | null; catalogueName: string | null; quality: string | null; code: string; metres: number };

const n = (s: string | null | undefined) => (s ?? "").trim().toLowerCase();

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
  status: "met" | "short" | "not_set" | "not_applicable";
  shortBy: number;
  requestIds: number[];
};
const r2 = (x: number) => Math.round(x * 100) / 100;

/**
 * MOQ status of every unit among these lines. The lines are normally ONE group (a request's group demand, or the lines of one PO);
 * if several groups are passed they are still evaluated separately — the group is part of every unit, so metres never cross groups.
 */
export function evaluateUnits(rules: MoqRule[], lines: MoqLine[]): UnitStatus[] {
  const units = new Map<string, UnitStatus>();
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
    const u = units.get(key) ?? { unitKey: unitKeyOf(basis, l), label: unitLabelOf(basis, l), groupKey: l.groupKey, supplierId: l.supplierId, ruleId: rule?.id ?? null, basis: rule ? basis : null, moq: rule?.minMetres ?? null, metres: 0, status: "not_set" as UnitStatus["status"], shortBy: 0, requestIds: [] };
    u.metres = r2(u.metres + l.metres); if (l.requestId != null) u.requestIds.push(l.requestId);
    units.set(key, u);
  }
  for (const u of units.values()) {
    if (u.status === "not_applicable" || u.moq == null) continue;
    u.shortBy = r2(Math.max(0, u.moq - u.metres));
    u.status = u.shortBy > 0 ? "short" : "met";
  }
  return [...units.values()];
}

export type MoqException = { groupKey: string; supplierId: number; unitKey: string; agreedMetres: number; status: string };
export type PoMoqCheck = { ok: boolean; blocked: UnitStatus[]; awaitingOwner: UnitStatus[]; covered: UnitStatus[]; notSet: UnitStatus[]; met: UnitStatus[]; notApplicable: UnitStatus[] };

/**
 * Can this purchase order be placed? Below-MOQ units are BLOCKED by default. A unit below its MOQ passes only with an exception that has BOTH
 * the supplier's recorded agreement AND the owner's approval (status "approved") for the same group + supplier + unit, and the PO must carry at
 * least the agreed quantity. "MOQ Not Set" is not a block (there is nothing to enforce) but is reported.
 */
export function poMoqCheck(rules: MoqRule[], poLines: MoqLine[], exceptions: MoqException[]): PoMoqCheck {
  const units = evaluateUnits(rules, poLines);
  const out: PoMoqCheck = { ok: true, blocked: [], awaitingOwner: [], covered: [], notSet: [], met: [], notApplicable: [] };
  for (const u of units) {
    if (u.status === "not_applicable") out.notApplicable.push(u);
    else if (u.status === "not_set") out.notSet.push(u);
    else if (u.status === "met") out.met.push(u);
    else {
      const ex = exceptions.filter((e) => e.groupKey === u.groupKey && e.supplierId === u.supplierId && e.unitKey === u.unitKey);
      const approved = ex.find((e) => e.status === "approved" && u.metres >= e.agreedMetres);
      if (approved) out.covered.push(u);
      else if (ex.some((e) => e.status === "agreement_recorded")) { out.awaitingOwner.push(u); out.blocked.push(u); }
      else out.blocked.push(u);
    }
  }
  out.ok = out.blocked.length === 0;
  return out;
}

export const moqText = (u: UnitStatus) =>
  u.status === "not_applicable" ? "Individual order — MOQ not applicable"
  : u.status === "not_set" ? "MOQ Not Set"
  : u.status === "met" ? `MOQ met — ${u.metres} m of ${u.moq} m`
  : `Below MOQ — ${u.shortBy} m short (${u.metres} m of ${u.moq} m)`;

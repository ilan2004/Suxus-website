/**
 * One-time data fixes that need code (not just SQL). Run right after the migrations — on deploy
 * (scripts/migrate.ts) and on local start (db/index.ts). Each fix runs once: it is marked done in `counters`.
 * Relative imports only: this file also runs under tsx in the deploy script.
 */
import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import { SUPPLIER_MASTERS, mapCatalogue, NO_SUPPLIER } from "./supplier-map";
import * as schema from "./db/schema";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyDb = any;

/* ───── Sleeve notes in Remarks → Sleeve at armpit / Sleeve at elbow ───── */

const NUM = String.raw`(\d+(?:\.\d+)?)`;
// keyword, optional "loose", optional ":"/"=", the number — and not followed by another figure ("16-17", "16/17")
const ARMPIT = new RegExp(String.raw`(?:കക്ഷം|കക്ഷ|arm\s*pit)\s*(?:loose|ലൂസ്)?\s*[:=]?\s*` + NUM + String.raw`(?!\s*[\d./\-–])`, "giu");
const ELBOW = new RegExp(String.raw`(?:കൈ\s*മുട്ട്|elbow)\s*(?:loose|ലൂസ്)?\s*[:=]?\s*` + NUM + String.raw`(?!\s*[\d./\-–])`, "giu");
const HAS_ARMPIT = /കക്ഷ|arm\s*pit/iu;
const HAS_ELBOW = /കൈ\s*മുട്ട്|elbow/iu;

/** Removes the moved note and tidies what is left ("pocket, കക്ഷം loose 16, collar" → "pocket, collar"). */
function cut(text: string, re: RegExp) {
  return text
    .replace(re, " ")
    .split(/\s*[,·;/]\s*/)
    .map((p) => p.replace(/\s{2,}/g, " ").trim())
    .filter(Boolean)
    .join(", ");
}

export type SleeveNoteResult = { moved: number; armpit: number; elbow: number; records: number; unsure: { id: number; reason: string; remark: string }[] };

/** Pure: what to do with one record. Exported for tests. */
export function planSleeveNotes(m: { garmentType: string; remarks: string | null; values: Record<string, number | null> }) {
  const remark = m.remarks ?? "";
  const out: { values: Record<string, number>; remarks: string | null; reasons: string[] } = { values: {}, remarks: m.remarks, reasons: [] };
  if (!HAS_ARMPIT.test(remark) && !HAS_ELBOW.test(remark)) return out;
  if (m.garmentType !== "Shirt") {
    out.reasons.push(`sleeve note on a ${m.garmentType} (only Shirt has these fields)`);
    return out;
  }
  let text = remark;
  for (const [key, has, re, label] of [
    ["Sleeve armpit", HAS_ARMPIT, ARMPIT, "armpit"],
    ["Sleeve elbow", HAS_ELBOW, ELBOW, "elbow"],
  ] as const) {
    if (!has.test(text)) continue;
    const hits = [...text.matchAll(new RegExp(re.source, re.flags))];
    const mentions = (text.match(new RegExp(has.source, "giu")) ?? []).length;
    if (hits.length !== 1 || mentions !== 1) {
      out.reasons.push(hits.length === 0 ? `${label} mentioned but no single clear number` : `${label} mentioned more than once`);
      continue;
    }
    const value = Number(hits[0][1]);
    const existing = m.values[key];
    if (existing != null && existing !== value) {
      out.reasons.push(`${label}: field already ${existing}, note says ${value}`);
      continue;
    }
    out.values[key] = value;
    text = cut(text, new RegExp(re.source, re.flags));
  }
  if (Object.keys(out.values).length) out.remarks = text || null;
  return out;
}

async function fixSleeveNotes(db: AnyDb): Promise<SleeveNoteResult> {
  const rows: { id: number; garmentType: string; remarks: string | null; values: Record<string, number | null> }[] = await db
    .select({ id: schema.measurements.id, garmentType: schema.measurements.garmentType, remarks: schema.measurements.remarks, values: schema.measurements.values })
    .from(schema.measurements);
  const res: SleeveNoteResult = { moved: 0, armpit: 0, elbow: 0, records: 0, unsure: [] };
  for (const m of rows) {
    const plan = planSleeveNotes(m);
    const keys = Object.keys(plan.values);
    if (keys.length) {
      await db
        .update(schema.measurements)
        .set({ values: { ...m.values, ...plan.values }, remarks: plan.remarks, updatedAt: new Date() })
        .where(eq(schema.measurements.id, m.id));
      res.records++;
      res.moved += keys.length;
      if (plan.values["Sleeve armpit"] != null) res.armpit++;
      if (plan.values["Sleeve elbow"] != null) res.elbow++;
    }
    for (const reason of plan.reasons) res.unsure.push({ id: m.id, reason, remark: m.remarks ?? "" });
  }
  // Leave the result where the Owner sees it (Measurements page) and a row per note to check
  await db.insert(schema.auditLog).values({
    staffName: "system",
    action: "update",
    entity: "measurement",
    summary: `Sleeve notes: ${res.moved} moved from Remarks (${res.armpit} armpit, ${res.elbow} elbow) on ${res.records} record(s); ${res.unsure.length} to check`,
  });
  if (res.unsure.length)
    await db.insert(schema.auditLog).values(
      res.unsure.map((u) => ({ staffName: "system", action: "update", entity: "measurement-check", entityId: String(u.id), summary: `${u.reason} — “${u.remark}”` })),
    );
  return res;
}

/* ───── Fabric per order item: the order's fabric copied onto each of its items ───── */

export type ItemFabricResult = { orders: number; items: number; skipped: { orderNo: string; reason: string }[] };

/**
 * Before, the fabric belonged to the ORDER (its linked fabric bill). Each garment now has its own. For every order whose
 * bill has exactly one shop fabric, that fabric is copied onto each item that has none yet. An order whose bill has
 * several fabrics is left for a person to choose (which cloth belongs to which garment cannot be known) and listed.
 */
async function fixItemFabricFromBill(db: AnyDb): Promise<ItemFabricResult> {
  const res: ItemFabricResult = { orders: 0, items: 0, skipped: [] };
  const orders: { id: number; orderNo: string; saleId: number }[] = await db
    .select({ id: schema.orders.id, orderNo: schema.orders.orderNo, saleId: schema.orders.saleId })
    .from(schema.orders)
    .where(isNotNull(schema.orders.saleId));
  for (const o of orders) {
    const [sale] = await db.select({ cancelled: schema.sales.cancelled }).from(schema.sales).where(eq(schema.sales.id, o.saleId));
    if (!sale || sale.cancelled) continue;
    const lines: { fabricId: number | null }[] = await db.select({ fabricId: schema.saleItems.fabricId }).from(schema.saleItems).where(eq(schema.saleItems.saleId, o.saleId));
    const fabrics = [...new Set(lines.map((l) => l.fabricId).filter((x): x is number => !!x))];
    if (fabrics.length !== 1) {
      if (fabrics.length > 1) res.skipped.push({ orderNo: o.orderNo, reason: `bill has ${fabrics.length} fabrics — choose per garment` });
      continue;
    }
    const items: { id: number }[] = await db.select({ id: schema.orderItems.id }).from(schema.orderItems).where(eq(schema.orderItems.orderId, o.id));
    if (!items.length) continue;
    const have: { id: number }[] = await db
      .select({ id: schema.orderItemFabrics.orderItemId })
      .from(schema.orderItemFabrics)
      .where(inArray(schema.orderItemFabrics.orderItemId, items.map((i) => i.id)));
    const todo = items.filter((i) => !have.some((h) => h.id === i.id));
    if (!todo.length) continue;
    await db.insert(schema.orderItemFabrics).values(todo.map((i) => ({ orderItemId: i.id, fabricId: fabrics[0] })));
    res.orders++;
    res.items += todo.length;
  }
  await db.insert(schema.auditLog).values({
    staffName: "system",
    action: "update",
    entity: "order",
    summary: `Fabric per garment: the order's fabric copied onto ${res.items} item(s) in ${res.orders} order(s)${res.skipped.length ? `; ${res.skipped.length} order(s) with several fabrics left to choose: ${res.skipped.map((x) => x.orderNo).join(", ")}` : ""}`,
  });
  return res;
}


/* ───── P3: supplier masters + catalogue → supplier mapping (migration 0040) ───── */

const rowsOf = (r: unknown): Record<string, unknown>[] => (Array.isArray(r) ? r : ((r as { rows?: unknown[] }).rows ?? [])) as Record<string, unknown>[];

/**
 * Supplier master records (Shree Uniforms, Erode · AMCOR, Manjeri) and the Owner-approved catalogue → supplier mapping
 * (all old catalogues → Shree; all new → AMCOR; Accord → pending). Never overwrites without an audit row; never changes
 * the importer's source label (catalogue_versions.supplier_name); a catalogue in no approved list stays unassigned.
 */
export async function fixSupplierIdentity(db: AnyDb) {
  const res = { masters: { created: 0, adopted: 0, existing: 0 }, catalogues: { mapped: 0, relinked: 0, pending: 0, unmapped: [] as string[] }, requests: 0, poLines: 0 };
  const log = async (entity: string, id: number | null, summary: string) => db.insert(schema.auditLog).values({ staffName: "system", action: "update", entity, entityId: id == null ? null : String(id), summary });
  // 1. masters
  const ids: Record<string, number> = {};
  for (const m of SUPPLIER_MASTERS) {
    const byCode = rowsOf(await db.execute(sql`select id from suppliers where code = ${m.code}`));
    if (byCode[0]) { ids[m.code] = Number(byCode[0].id); res.masters.existing++; continue; }
    const first = m.name.split(",")[0].trim().toLowerCase();
    const byName = rowsOf(await db.execute(sql`select id, name from suppliers where code is null and (lower(name) = ${m.name.toLowerCase()} or lower(name) like ${first + "%"}) order by id limit 1`));
    if (byName[0]) {
      await db.execute(sql`update suppliers set code = ${m.code}, updated_at = now() where id = ${Number(byName[0].id)}`);
      ids[m.code] = Number(byName[0].id); res.masters.adopted++;
      await log("supplier", ids[m.code], `Supplier master: existing supplier "${String(byName[0].name)}" marked as ${m.code} (${m.name})`);
      continue;
    }
    const ins = rowsOf(await db.execute(sql`insert into suppliers (name, type, place, notes) values (${m.name}, ${"Fabric supplier"}, ${m.place}, ${m.note}) returning id`));
    ids[m.code] = Number(ins[0].id); res.masters.created++;
    await db.execute(sql`update suppliers set code = ${m.code} where id = ${ids[m.code]}`);
    await log("supplier", ids[m.code], `Supplier master created: ${m.name} (${m.code})`);
  }
  // 2. catalogues
  const has = (t: string) => db.execute(sql`select to_regclass(${t}) as t`).then((r: unknown) => !!rowsOf(r)[0]?.t);
  if (await has("catalogue_versions")) {
    const vs = rowsOf(await db.execute(sql`select id, supplier_id, supplier_name, source_pdf, brand_name, catalogue_name, supplier_assignment from catalogue_versions order by id`));
    for (const v of vs) {
      const m = mapCatalogue(String(v.source_pdf)) ?? mapCatalogue(String(v.supplier_name));
      if (!m) { res.catalogues.unmapped.push(String(v.source_pdf)); continue; }
      const supplierId = m.supplier ? ids[m.supplier] : null;
      const catName = (v.catalogue_name as string | null) ?? m.catalogue ?? String(v.source_pdf).replace(/\.pdf$/i, "");
      const brand = (v.brand_name as string | null) ?? m.brand;
      const old = v.supplier_id == null ? null : Number(v.supplier_id);
      await db.execute(sql`update catalogue_versions set supplier_id = ${supplierId}, brand_name = ${brand}, catalogue_name = ${catName}, supplier_assignment = ${m.assignment}, supplier_basis = ${m.basis} where id = ${Number(v.id)}`);
      if (m.assignment === "pending_identification") res.catalogues.pending++;
      else res.catalogues.mapped++;
      if (old !== supplierId) {
        if (old != null) res.catalogues.relinked++;
        await log("catalogue-version", Number(v.id), `Supplier of "${String(v.source_pdf)}": ${old ?? "none"} → ${supplierId ?? "none"} (${m.basis}); brand "${brand}", catalogue "${catName}". Source label "${String(v.supplier_name)}" kept.`);
      }
    }
  }
  // 3. requests / PO lines already made: add the identity; a supplier is filled only where it is empty
  if (await has("procurement_requests")) {
    const r1 = rowsOf(await db.execute(sql`update procurement_requests r set
        catalogue_version_id = coalesce(r.catalogue_version_id, i.version_id),
        brand_name = coalesce(r.brand_name, v.brand_name),
        catalogue_name = coalesce(r.catalogue_name, v.catalogue_name),
        quality = coalesce(r.quality, i.collection_name),
        supplier_id = coalesce(r.supplier_id, case when v.supplier_assignment = 'assigned' then v.supplier_id end)
      from catalogue_items i join catalogue_versions v on v.id = i.version_id where r.catalogue_item_id = i.id returning r.id`));
    res.requests = r1.length;
    await db.execute(sql`update procurement_requests r set supplier_name = s.name from suppliers s where r.supplier_id = s.id and r.supplier_name <> s.name`);
    const r2 = rowsOf(await db.execute(sql`update procurement_po_lines l set catalogue_version_id = coalesce(l.catalogue_version_id, r.catalogue_version_id), brand_name = coalesce(l.brand_name, r.brand_name), catalogue_name = coalesce(l.catalogue_name, r.catalogue_name), quality = coalesce(l.quality, r.quality) from procurement_requests r where l.request_id = r.id returning l.id`));
    res.poLines = r2.length;
  }
  await log("supplier", null, `Supplier identity (0040): masters ${JSON.stringify(res.masters)}; catalogues mapped ${res.catalogues.mapped}, pending ${res.catalogues.pending}, re-linked ${res.catalogues.relinked}, left unassigned ${res.catalogues.unmapped.length}; requests ${res.requests}; PO lines ${res.poLines}. "${NO_SUPPLIER}" = no supplier yet.`);
  return res;
}

/* ───── Runner ───── */

const FIXES: { key: string; run: (db: AnyDb) => Promise<unknown> }[] = [
  { key: "fix:sleeve-notes", run: fixSleeveNotes },
  { key: "fix:item-fabric-from-bill", run: fixItemFabricFromBill },
  { key: "fix:p3-supplier-identity", run: fixSupplierIdentity },
];

export async function runDataFixes(db: AnyDb, log: (s: string) => void = () => {}) {
  const done: { key: string }[] = await db
    .select({ key: schema.counters.key })
    .from(schema.counters)
    .where(and(inArray(schema.counters.key, FIXES.map((f) => f.key)), eq(schema.counters.value, 1)));
  for (const fix of FIXES) {
    if (done.some((d) => d.key === fix.key)) continue;
    const result = await db.transaction(async (tx: AnyDb) => {
      const r = await fix.run(tx);
      await tx.insert(schema.counters).values({ key: fix.key, value: 1 }).onConflictDoUpdate({ target: schema.counters.key, set: { value: 1 } });
      return r;
    });
    log(`[data-fix] ${fix.key}: ${JSON.stringify(result)}`);
  }
}

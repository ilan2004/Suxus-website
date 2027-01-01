import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb, schema } from "./db";
import { getSetting } from "./settings";
import { checkDraft, draftAmount, draftTitle, KIND_LABEL, type DraftData, type DraftKind, type DraftLists } from "./entry-drafts";

const T = schema.entryDrafts;
export type DraftRow = typeof T.$inferSelect;

export async function draftLists(): Promise<DraftLists> {
  const [l, comps] = await Promise.all([getSetting("lists"), getSetting("compositions")]);
  return { setupCategory: l.setupCategory, partner: l.partner, paymentMode: l.paymentMode, compositions: comps.map((c) => c.name) };
}

const norm = (s: string | null | undefined) => (s ?? "").toLowerCase().replace(/&/g, "and").replace(/[^\p{L}\p{M}\p{N}]/gu, "");
const phones = (s: string | null | undefined) => (s ?? "").split(/[,/;]|\s{2,}/).map((x) => x.replace(/\D/g, "").slice(-10)).filter((x) => x.length === 10);
const inr = (n: number) => `₹${n.toLocaleString("en-IN")}`;

/** The supplier a draft names, by name or "other names" — null when there is none (or more than one). */
export async function supplierByName(name: string): Promise<{ id: number; name: string } | null> {
  const want = norm(name);
  if (!want) return null;
  const all = await (await getDb()).select({ id: schema.suppliers.id, name: schema.suppliers.name, aliases: schema.suppliers.aliases }).from(schema.suppliers);
  const exact = all.filter((s) => norm(s.name) === want);
  const hit = exact.length ? exact : all.filter((s) => (s.aliases ?? "").split(",").some((a) => norm(a) === want));
  return hit.length === 1 ? { id: hit[0].id, name: hit[0].name } : null;
}

/** What the ERP (or another waiting draft) already has that looks like this entry. */
export async function lookalikes(kind: DraftKind, data: unknown, exceptId?: number): Promise<string[]> {
  const db = await getDb();
  const out: string[] = [];
  if (kind === "supplier") {
    const d = data as DraftData["supplier"];
    const mine = phones(d.phone);
    for (const s of await db.select().from(schema.suppliers)) {
      const why = norm(s.name) === norm(d.name) ? "same name" : d.gstNo && norm(s.gstNo) === norm(d.gstNo) ? "same GSTIN" : phones(s.phone).some((p) => mine.includes(p)) ? "same phone" : null;
      if (why) out.push(`Supplier ${s.name} (id ${s.id}): ${why}`);
    }
  } else if (kind === "setup_expense") {
    const d = data as DraftData["setup_expense"];
    const S = schema.setupExpenses;
    for (const e of await db.select().from(S).where(sql`(${S.date} = ${d.date} and ${S.amount} = ${d.amount}) or ${S.billNo} is not null`)) {
      const bill = !!d.billNo && norm(e.billNo) === norm(d.billNo);
      if (bill || (e.date === d.date && e.amount === d.amount)) out.push(`Setup expense ${e.id} "${e.description ?? e.category}": ${bill ? "same bill no." : `same date and ${inr(d.amount)}`}`);
    }
  } else {
    const sup = await supplierByName((data as DraftData["purchase"]).supplier);
    if (sup && kind === "supplier_payment") {
      const d = data as DraftData["supplier_payment"];
      const P = schema.supplierPayments;
      for (const p of await db.select().from(P).where(eq(P.supplierId, sup.id))) {
        const ref = !!d.ref && norm(p.ref) === norm(d.ref);
        if (ref || (p.date === d.date && p.amount === d.amount)) out.push(`Payment ${p.id} to ${sup.name}: ${ref ? "same reference" : `same date and ${inr(d.amount)}`}`);
      }
    } else if (sup) {
      const d = data as DraftData["purchase"];
      const total = draftAmount(kind, data)!;
      const P = schema.purchases;
      for (const p of await db.select().from(P).where(eq(P.supplierId, sup.id))) {
        const no = !!d.invoiceNo && norm(p.invoiceNo) === norm(d.invoiceNo);
        if (no || (p.date === d.date && Math.abs(p.total - total) <= 1)) out.push(`Purchase ${p.id} from ${sup.name}: ${no ? "same bill no." : `same date and ${inr(total)}`}`);
      }
    }
  }
  // two drafts for the same thing
  const title = norm(draftTitle(kind, data));
  const amount = draftAmount(kind, data);
  const day = (data as { date?: string }).date;
  for (const w of await db.select().from(T).where(and(inArray(T.status, ["pending", "approving"]), eq(T.kind, kind)))) {
    if (w.id === exceptId) continue;
    const same = kind === "supplier" ? norm(draftTitle(kind, w.data)) === title : draftAmount(kind, w.data) === amount && (w.data as { date?: string }).date === day && (kind === "setup_expense" || norm(draftTitle(kind, w.data)) === title);
    if (same) out.push(`Another draft (${w.id}) has the same ${kind === "supplier" ? "name" : "date and amount"}`);
  }
  return out.slice(0, 6);
}

export class DraftError extends Error {}
const MAX_WAITING = 200;

/** Keeps a new draft. The very same draft sent twice (an app retrying) gives back the first one. */
export async function addDraft(kind: DraftKind, input: unknown, by: { staffId: number; connectionId: number; appName: string }) {
  const c = checkDraft(kind, input, await draftLists());
  if (!c.ok) throw new DraftError(c.error);
  const db = await getDb();
  const waiting = await db.select().from(T).where(eq(T.status, "pending"));
  const twin = waiting.find((w) => w.kind === kind && canon(w.data) === canon(c.data));
  if (!twin && waiting.length >= MAX_WAITING) throw new DraftError(`${MAX_WAITING} drafts are already waiting. Approve or delete some in the ERP first`);
  const row = twin ?? (await db.insert(T).values({ kind, data: c.data as Record<string, unknown>, staffId: by.staffId, connectionId: by.connectionId, appName: by.appName }).returning())[0];
  const warnings = await lookalikes(kind, c.data, row.id);
  if (kind !== "supplier" && kind !== "setup_expense") {
    const name = (c.data as DraftData["purchase"]).supplier;
    if (!(await supplierByName(name))) {
      const drafted = waiting.some((w) => w.kind === "supplier" && norm(draftTitle("supplier", w.data)) === norm(name));
      warnings.push(drafted ? `Supplier "${name}" is itself a draft: it must be approved first` : `No supplier called "${name}" in the ERP. Draft the supplier too, or use the name as it is there`);
    }
  }
  return { id: row.id, already: !!twin, warnings };
}

const canon = (v: unknown): string => (Array.isArray(v) ? `[${v.map(canon).join()}]` : v && typeof v === "object" ? `{${Object.entries(v).filter(([, x]) => x !== undefined).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => `${k}:${canon(x)}`).join()}}` : JSON.stringify(v));

export async function listDrafts(status?: string) {
  const db = await getDb();
  const rows = await db.select().from(T).where(status ? eq(T.status, status) : undefined).orderBy(desc(T.id)).limit(200);
  return rows.map((r) => ({ id: r.id, kind: r.kind, what: KIND_LABEL[r.kind as DraftKind]?.en, status: r.status, title: draftTitle(r.kind as DraftKind, r.data), amount: draftAmount(r.kind as DraftKind, r.data), data: r.data, error: r.error, savedAsId: r.recordId, decidedBy: r.decidedBy, createdAt: r.createdAt }));
}

/** An app takes back a draft it made itself, while nobody has decided on it. */
export async function withdrawDraft(id: number, connectionId: number) {
  const [row] = await (await getDb())
    .update(T)
    .set({ status: "withdrawn", updatedAt: new Date() })
    .where(and(eq(T.id, id), eq(T.status, "pending"), eq(T.connectionId, connectionId)))
    .returning({ id: T.id });
  if (!row) throw new DraftError("No waiting draft of yours has this id");
}

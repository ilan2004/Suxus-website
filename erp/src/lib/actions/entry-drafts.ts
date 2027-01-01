"use server";

import { revalidatePath } from "next/cache";
import { and, eq, lt } from "drizzle-orm";
import { audit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { billOf, checkDraft, draftAmount, draftTitle, KIND_LABEL, type DraftData, type DraftKind } from "@/lib/entry-drafts";
import { draftLists, lookalikes, supplierByName, type DraftRow } from "@/lib/entry-drafts-db";
import { saveScannedBill } from "./bill-scan";
import { saveSetupExpense } from "./business";
import { paySupplier, savePurchase, saveSupplier } from "./purchases";
import { fail, ok, type Result } from "./util";

const T = schema.entryDrafts;
/** an Approve that never came back (the page was closed, the server stopped) can be freed after this long */
const STUCK_MS = 2 * 60_000;

function refresh() {
  revalidatePath("/drafts");
}

/** Saves the draft through the ERP's own form action → the id of the new record. */
async function post(kind: DraftKind, data: unknown): Promise<Result<{ id: number; href: string }>> {
  const done = (r: Result<{ id: number }>, href: (id: number) => string): Result<{ id: number; href: string }> => (r.ok ? ok({ id: r.data.id, href: href(r.data.id) }) : r);
  if (kind === "supplier") return done(await saveSupplier(data as DraftData["supplier"]), (id) => `/suppliers/${id}`);
  if (kind === "setup_expense") {
    const d = data as DraftData["setup_expense"];
    return done(await saveSetupExpense({ ...d, hasBill: !!d.billNo }), () => "/setup-expenses");
  }
  const name = (data as DraftData["purchase"]).supplier;
  const sup = await supplierByName(name);
  if (!sup) return fail(`Supplier "${name}" is not in Suppliers. Approve or add the supplier first`);
  if (kind === "supplier_payment") {
    const { supplier: _, ...d } = data as DraftData["supplier_payment"];
    return done(await paySupplier({ ...d, supplierId: sup.id }), () => `/suppliers/${sup.id}`);
  }
  if (kind === "purchase") {
    const { supplier: _, ...d } = data as DraftData["purchase"];
    return done(await savePurchase({ ...d, supplierId: sup.id, paid: 0 }), () => "/purchases");
  }
  const d = data as DraftData["fabric_bill"];
  const r = await saveScannedBill({
    ...billOf(d),
    files: [],
    supplierId: sup.id,
    billNo: d.invoiceNo,
    date: d.date,
    targets: d.lines.map((l, i) => ({ lineNo: i + 1, qty: l.qty, newItem: { brand: l.brand, composition: l.composition, shade: l.shade, type: l.type, saleRate: l.saleRate, remarks: l.remarks } })),
  });
  return r.ok ? ok({ id: r.data.purchaseId, href: `/purchases/${r.data.purchaseId}` }) : r;
}

export type Approval = { id: number; href: string } | { lookalikes: string[] };

/** The owner's Approve: the only way a draft becomes an entry. */
export async function approveDraft(id: number, anyway = false): Promise<Result<Approval>> {
  const user = await requireUser({ can: "money" });
  const db = await getDb();
  const [row] = (await db.select().from(T).where(eq(T.id, id))) as DraftRow[];
  if (!row || row.status !== "pending") return fail("This draft is no longer waiting");
  const kind = row.kind as DraftKind;
  const c = checkDraft(kind, row.data, await draftLists());
  if (!c.ok) return fail(`${c.error}. Edit the draft first`);
  if (!anyway) {
    const like = await lookalikes(kind, c.data, id);
    if (like.length) return ok({ lookalikes: like });
  }
  // claimed in one step: two taps (or two phones) cannot save it twice. updatedAt = the version just read
  const [mine] = await db.update(T).set({ status: "approving", error: null, updatedAt: new Date() }).where(and(eq(T.id, id), eq(T.status, "pending"), eq(T.updatedAt, row.updatedAt))).returning({ id: T.id });
  if (!mine) return fail("This draft was just changed. Look at it again");
  let r: Result<{ id: number; href: string }>;
  try {
    r = await post(kind, c.data);
  } catch (e) {
    console.error("[drafts] approve", id, e);
    r = fail("The ERP could not save this just now");
  }
  if (!r.ok) {
    await db.update(T).set({ status: "pending", error: r.error, updatedAt: new Date() }).where(eq(T.id, id));
    refresh();
    return r;
  }
  await db.update(T).set({ status: "approved", recordId: r.data.id, recordHref: r.data.href, decidedBy: user.name, updatedAt: new Date() }).where(eq(T.id, id));
  const amount = draftAmount(kind, c.data);
  await audit(db, user, "update", "entry_draft", id, `Approved ${KIND_LABEL[kind].en} from ${row.appName}: ${draftTitle(kind, c.data)}${amount != null ? ` ₹${amount}` : ""} → ${r.data.id}`);
  refresh();
  return ok(r.data);
}

/** Corrects a waiting draft. */
export async function editDraft(id: number, input: unknown): Promise<Result<null>> {
  const user = await requireUser({ can: "money" });
  const db = await getDb();
  const [row] = (await db.select().from(T).where(eq(T.id, id))) as DraftRow[];
  if (!row || row.status !== "pending") return fail("This draft is no longer waiting");
  const c = checkDraft(row.kind as DraftKind, input, await draftLists());
  if (!c.ok) return fail(c.error);
  const [done] = await db.update(T).set({ data: c.data as Record<string, unknown>, error: null, updatedAt: new Date() }).where(and(eq(T.id, id), eq(T.status, "pending"))).returning({ id: T.id });
  if (!done) return fail("This draft is no longer waiting");
  await audit(db, user, "update", "entry_draft", id, "Draft corrected");
  refresh();
  return ok(null);
}

export async function discardDraft(id: number): Promise<Result<null>> {
  const user = await requireUser({ can: "money" });
  const db = await getDb();
  const [done] = await db.update(T).set({ status: "discarded", decidedBy: user.name, updatedAt: new Date() }).where(and(eq(T.id, id), eq(T.status, "pending"))).returning({ id: T.id });
  if (!done) return fail("This draft is no longer waiting");
  await audit(db, user, "delete", "entry_draft", id);
  refresh();
  return ok(null);
}

/** An Approve that was cut off: the owner has looked whether the entry was saved, and puts the draft back or closes it. */
export async function settleStuckDraft(id: number, saved: boolean): Promise<Result<null>> {
  const user = await requireUser({ can: "money" });
  const db = await getDb();
  const [done] = await db
    .update(T)
    .set(saved ? { status: "approved", decidedBy: user.name, updatedAt: new Date() } : { status: "pending", updatedAt: new Date() })
    .where(and(eq(T.id, id), eq(T.status, "approving"), lt(T.updatedAt, new Date(Date.now() - STUCK_MS))))
    .returning({ id: T.id });
  if (!done) return fail("It may still be saving. Try again in two minutes");
  await audit(db, user, "update", "entry_draft", id, saved ? "Was already saved" : "Put back to waiting");
  refresh();
  return ok(null);
}

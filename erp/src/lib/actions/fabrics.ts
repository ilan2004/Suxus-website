"use server";

import { revalidatePath } from "next/cache";
import { eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema, type DB } from "@/lib/db";
import { features } from "@/lib/db/features";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { nextNumber, pad } from "@/lib/numbering";
import { rememberDeleted } from "@/lib/import-tombstone";
import { can } from "@/lib/permissions";
import { PATTERNS } from "@/lib/fabric-patterns";
import { getSetting } from "@/lib/settings";
import { autoMrp } from "@/lib/mrp";
import { DESCRIPTION_MAX, cleanDescription, qualityKey } from "@/lib/item-description";
import { codePrefix, round2 } from "@/lib/utils";
import { fail, money, ok, optDate, optId, optText, zodError, type Result } from "./util";
import { createUploadTargets, deletePhotos, isOurPhotoUrl, storageMode, type UploadTarget } from "@/lib/storage";

const HEX = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "Colour must be a hex value like #1F2A44");
const PhotoLog = z.object({
  imageWidth: z.number().int(),
  imageHeight: z.number().int(),
  cardFound: z.boolean(),
  cardLongPx: z.number().nullable(),
  cardShortPx: z.number().nullable(),
  mmPerPx: z.number().nullable(),
  periodPx: z.number().nullable(),
  repeatAxis: z.string().nullable(),
  repeatCount: z.number().nullable(),
  repeatStrength: z.number().nullable(),
  patternMm: z.number().nullable(),
  colours: z.array(z.object({ hex: HEX, share: z.number() })).max(3),
});

const FabricInput = z.object({
  id: z.number().int().optional(),
  brand: z.string().trim().min(1, "Brand / quality is required"),
  barcode: optText,
  /** metre (cloth) or piece (gift boxes …) */
  unit: z.enum(["metre", "piece"]).default("metre"),
  type: optText,
  shade: optText,
  composition: z.string().trim().min(1, "Composition is required (it decides the code)"),
  colourFamily: optText,
  supplierId: optId,
  purchaseDate: optDate,
  purchaseMtr: money,
  costPerMtr: money,
  saleRate: money,
  /** MRP per metre / piece; empty = automatic (selling price + Settings %) */
  mrp: z.coerce.number<number>().min(0).nullable().optional(),
  /** Family price (no margin, for the owner and relatives); empty = none */
  familyPrice: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number<number>().min(0).nullable()).optional(),
  /** cloth sold in whole pieces: metres in one piece (shown on the website, label and bill) */
  pieceMtr: z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number<number>().positive("Length must be more than 0").max(100).nullable()).optional(),
  /** named group (website section); empty = none */
  collection: z.string().trim().max(60, "Collection name is too long").nullable().optional(),
  remarks: optText,
  /** "Item description" for customers. Undefined = nothing about it changes. */
  description: z
    .object({
      /** quality = the text of every fabric with this Brand / Quality · fabric = this fabric only */
      scope: z.enum(["quality", "fabric"]),
      /** undefined = the quality's text stays as it is (only the scope is set) */
      text: z.string().max(DESCRIPTION_MAX, `Item description is too long — ${DESCRIPTION_MAX} letters at most`).nullable().optional(),
    })
    .optional(),
  active: z.boolean().default(true),
  /** Opening stock: partner who brought this fabric in (null = business purchase). */
  broughtInBy: optText,
  /** Main photo first. Undefined = leave photos unchanged. url = customer-facing (card cropped out). */
  photos: z
    .array(
      z.object({
        url: z.string(),
        thumb: z.string(),
        /** Original WITH the scale card — measurement only. */
        original: z.string().nullable().optional(),
        /** What the analysis found, for the measurement log (only photos added now). */
        log: PhotoLog.nullable().optional(),
      }),
    )
    .max(4, "Up to 4 photos per fabric")
    .optional(),
  /** Pattern / colour (filled automatically from the main photo; "hand" values are never overwritten). */
  pattern: z.enum(PATTERNS).nullable().optional(),
  patternMm: z.coerce.number<number>().min(0).max(1000).nullable().optional(),
  patternMmSource: z.enum(["card", "hand"]).nullable().optional(),
  dominantHex: HEX.nullable().optional(),
  secondaryHexes: z.array(HEX).max(2).optional(),
  colourSources: z.array(z.enum(["auto", "hand"])).max(3).optional(),
  /** Edit: also give it a new code that fits the composition (LIN-028 → PCL-026) */
  recode: z.boolean().optional(),
});
export type FabricInput = z.input<typeof FabricInput>;

export async function saveFabric(input: FabricInput): Promise<Result<{ id: number; code: string }>> {
  const user = await requireUser();
  const parsed = FabricInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const { id, photos, recode, description, ...all } = parsed.data;
  if (all.unit === "piece" && !Number.isInteger(all.purchaseMtr)) return fail("Pieces are whole numbers — enter the count without decimals");
  // MRP: typed (kept as it is; a supplier's MRP stays "supplier" while unchanged), or automatic from the selling price
  const shop = await getSetting("shop");
  const typedMrp = all.mrp != null && all.mrp > 0 ? round2(all.mrp) : null;
  let mrpSource: string | null = typedMrp != null ? "hand" : null;
  if (typedMrp != null && id) {
    const [was] = await (await getDb()).select({ mrp: schema.fabrics.mrp, src: schema.fabrics.mrpSource }).from(schema.fabrics).where(eq(schema.fabrics.id, id));
    if (was?.mrp === typedMrp && was.src) mrpSource = was.src;
  }
  const mrp = typedMrp ?? autoMrp(all.saleRate, shop.mrpMarkupPct ?? 20);
  if (typedMrp == null) mrpSource = mrp != null ? "auto" : null;
  all.mrp = mrp;
  if (all.familyPrice !== undefined) all.familyPrice = all.familyPrice && all.familyPrice > 0 ? round2(all.familyPrice) : null;
  if (all.collection !== undefined) all.collection = await sameCollection(all.collection);
  // a length only means something for an item counted in pieces
  if (all.pieceMtr !== undefined) all.pieceMtr = all.unit === "piece" && all.pieceMtr ? round2(all.pieceMtr) : null;
  (all as { mrpSource?: string | null }).mrpSource = mrpSource;
  // Without the cost-price / money permissions those fields were never shown — keep what is stored
  const { costPerMtr, broughtInBy, purchaseMtr, ...others } = all;
  // Bought is set once when the fabric is created — after that only Add stock / Adjust stock change it
  // (before the Add stock database update, the form still edits it, as it always did)
  const lockBought = !!id && (await features()).stock;
  const rest = { ...others, ...(lockBought ? {} : { purchaseMtr }), ...(can(user.role, "costs") ? { costPerMtr } : {}), ...(can(user.role, "money") ? { broughtInBy } : {}) };
  if (photos?.some((p) => !isOurPhotoUrl(p.url) || !isOurPhotoUrl(p.thumb) || (p.original && !isOurPhotoUrl(p.original)))) return fail("Photo link not recognised — please upload again");
  // Pattern size only belongs to checks and stripes
  if (rest.pattern && rest.pattern !== "Check" && rest.pattern !== "Stripe") (rest.patternMm = null), (rest.patternMmSource = null);
  if (rest.patternMm == null) rest.patternMmSource = null;
  // the fabric's own text; with "all of this quality" it has none and shows the quality's text
  const ownText = description?.scope === "fabric" ? cleanDescription(description.text) : null;
  const d = {
    ...rest,
    ...(description ? { itemDescription: ownText } : {}),
    ...(photos
      ? { photoUrls: photos.map((p) => p.url), thumbUrls: photos.map((p) => p.thumb), photoOriginalUrls: photos.map((p) => p.original ?? null), thumbnailUrl: photos[0]?.thumb ?? null }
      : {}),
  };
  const db = await getDb();
  let row;
  if (id) {
    // The unit cannot change once the item has bills or stock entries — their figures are in the old unit
    const [cur] = await db.select({ unit: schema.fabrics.unit }).from(schema.fabrics).where(eq(schema.fabrics.id, id));
    if (cur && cur.unit !== d.unit) {
      const [{ n }] = await db
        .select({ n: sql<number>`(select count(*) from sale_items where fabric_id = ${id}) + (select count(*) from fabric_stock_moves where fabric_id = ${id})`.mapWith(Number) })
        .from(schema.fabrics)
        .where(eq(schema.fabrics.id, id));
      if (n > 0) return fail("This item already has bills or stock entries — its unit cannot be changed now");
    }
    const [before] = await db
      .select({ photoUrls: schema.fabrics.photoUrls, thumbUrls: schema.fabrics.thumbUrls, originals: schema.fabrics.photoOriginalUrls })
      .from(schema.fabrics)
      .where(eq(schema.fabrics.id, id));
    [row] = await db.update(schema.fabrics).set(d).where(eq(schema.fabrics.id, id)).returning();
    if (photos && before) {
      const keep = new Set([...row.photoUrls, ...row.thumbUrls, ...row.photoOriginalUrls.filter((u): u is string => !!u)]);
      await deletePhotos([...before.photoUrls, ...before.thumbUrls, ...before.originals.filter((u): u is string => !!u)].filter((u) => !keep.has(u)));
    }
    await audit(db, user, "update", "fabric", row.id, row.code);
    if (recode) {
      if (!can(user.role, "costs")) return fail("Saved, but only the owner can change the code");
      const code = await newCodeFor(user, row);
      if (code) row = { ...row, code };
    }
  } else {
    const prefix = (await prefixFor(d.composition)) ?? "OTH";
    const code = `${prefix}-${pad(await nextNumber(db, `fabric:${prefix}`), 3)}`;
    [row] = await db.insert(schema.fabrics).values({ ...d, code }).returning();
    await audit(db, user, "create", "fabric", row.id, `${row.code} ${row.brand}`);
  }
  if (description?.scope === "quality" && description.text !== undefined) await saveQualityText(db, user, row.brand, cleanDescription(description.text));
  // Measurement log: one row per newly analysed photo (card size, repeat, mm, colours)
  const logs = (photos ?? []).filter((p) => p.log);
  if (logs.length)
    await db.insert(schema.fabricPhotoLog).values(logs.map((p) => ({ ...p.log!, fabricId: row.id, photoUrl: p.url, originalUrl: p.original ?? null, createdBy: user.name })));
  revalidatePath("/fabrics");
  revalidatePath("/opening-stock");
  revalidatePath("/capital");
  revalidatePath("/settings");
  return ok({ id: row.id, code: row.code });
}

/** Item description of a Brand / Quality (null = take it away). Nothing on the fabrics themselves changes. */
async function saveQualityText(db: DB, user: Awaited<ReturnType<typeof requireUser>>, brand: string, text: string | null) {
  const t = schema.fabricDescriptions;
  const key = qualityKey(brand);
  const [was] = await db.select({ description: t.description }).from(t).where(eq(t.key, key));
  if ((was?.description ?? null) === text) return;
  if (text) await db.insert(t).values({ key, brand, description: text }).onConflictDoUpdate({ target: t.key, set: { description: text, updatedAt: new Date() } });
  else await db.delete(t).where(eq(t.key, key));
  await audit(db, user, "update", "fabric", null, `Item description ${text ? "saved" : "removed"} for all "${brand}"`);
}

const prefixFor = async (composition: string) => (await getSetting("compositions")).find((c) => c.name === composition)?.prefix ?? null;

/**
 * A new code for a fabric whose code does not fit its composition (a scanned bill saved lycra as LIN-028 → PCL-026).
 * Only the code changes: bills, stock, photos and orders hang on the fabric's id. Website orders keep the code itself,
 * so those are moved along. Returns null when the code already fits.
 */
async function newCodeFor(user: Awaited<ReturnType<typeof requireUser>>, f: { id: number; code: string; composition: string | null }): Promise<string | null> {
  const prefix = f.composition ? await prefixFor(f.composition) : null;
  if (!prefix || codePrefix(f.code) === prefix) return null;
  const db = await getDb();
  return db.transaction(async (tx) => {
    // a number that is really free, also when the counter fell behind (restored backup, import)
    let code = "";
    do code = `${prefix}-${pad(await nextNumber(tx, `fabric:${prefix}`), 3)}`;
    while ((await tx.select({ id: schema.fabrics.id }).from(schema.fabrics).where(eq(schema.fabrics.code, code))).length);
    await tx.update(schema.fabrics).set({ code }).where(eq(schema.fabrics.id, f.id));
    const orders = await tx
      .select({ id: schema.webOrders.id, items: schema.webOrders.items })
      .from(schema.webOrders)
      .where(sql`${schema.webOrders.items} @> ${JSON.stringify([{ fabricCode: f.code }])}::jsonb`);
    for (const o of orders)
      await tx
        .update(schema.webOrders)
        .set({ items: (o.items as { fabricCode?: string }[]).map((i) => (i.fabricCode === f.code ? { ...i, fabricCode: code } : i)) })
        .where(eq(schema.webOrders.id, o.id));
    await audit(tx, user, "update", "fabric", f.id, `Code ${f.code} → ${code}`);
    return code;
  });
}

/** The name as already used by other fabrics ("european pure linen" → "European Pure Linen"), so one collection never becomes two. */
async function sameCollection(name: string | null): Promise<string | null> {
  const want = (name ?? "").replace(/\s+/g, " ").trim();
  if (!want) return null;
  const [has] = await (await getDb()).select({ name: schema.fabrics.collection }).from(schema.fabrics).where(sql`lower(${schema.fabrics.collection}) = lower(${want})`).limit(1);
  return has?.name ?? want;
}

/** Fabric Stock → tick fabrics → Collection: puts them all in one collection, or takes them out (null). Nothing else changes. */
export async function setCollection(ids: number[], name: string | null): Promise<Result<{ changed: number; collection: string | null }>> {
  const user = await requireUser();
  const parsed = z.object({ ids: z.array(z.number().int().positive()).min(1, "Select the fabrics first").max(500, "Too many at once — 500 at most"), name: z.string().max(60, "Collection name is too long").nullable() }).safeParse({ ids, name });
  if (!parsed.success) return fail(zodError(parsed.error));
  const collection = await sameCollection(parsed.data.name);
  const db = await getDb();
  const changed = await db.transaction(async (tx) => {
    const rows = await tx.update(schema.fabrics).set({ collection }).where(inArray(schema.fabrics.id, parsed.data.ids)).returning({ code: schema.fabrics.code });
    if (rows.length) await audit(tx, user, "update", "fabric", null, `Collection ${collection ? `"${collection}"` : "removed"}: ${rows.map((r) => r.code).sort().join(", ")}`.slice(0, 1000));
    return rows.length;
  });
  revalidatePath("/fabrics");
  return ok({ changed, collection });
}

export async function deleteFabric(id: number): Promise<Result<"deleted" | "deactivated">> {
  const user = await requireUser({ can: "delete" });
  const db = await getDb();
  const used = await db.select({ id: schema.saleItems.id }).from(schema.saleItems).where(eq(schema.saleItems.fabricId, id)).limit(1);
  if (used.length) {
    await db.update(schema.fabrics).set({ active: false }).where(eq(schema.fabrics.id, id));
    await audit(db, user, "update", "fabric", id, "deactivated");
    revalidatePath("/fabrics");
    return ok("deactivated");
  }
  await rememberDeleted(db, "fabric", [id]);
  const [gone] = await db.delete(schema.fabrics).where(eq(schema.fabrics.id, id)).returning();
  if (gone) await deletePhotos([...gone.photoUrls, ...gone.thumbUrls]);
  await audit(db, user, "delete", "fabric", id);
  revalidatePath("/fabrics");
  return ok("deleted");
}

/** Signed upload URLs for one photo and its thumbnail (browser uploads straight to storage). */
export async function getPhotoUploadTargets(ext: "webp" | "jpg", withOriginal = false): Promise<Result<{ photo: UploadTarget; thumb: UploadTarget; original?: UploadTarget }>> {
  await requireUser();
  if (ext !== "webp" && ext !== "jpg") return fail("Unsupported image type");
  try {
    return ok(await createUploadTargets(ext, withOriginal === true));
  } catch (e) {
    return fail((e as Error).message);
  }
}

export async function photoStorageAvailable() {
  await requireUser();
  return storageMode() !== "off";
}

/** Price list → items: set the family price (and the category) of many items at once, after the preview. */
export async function applyPriceList(rows: { fabricId: number; familyPrice: number; composition: string | null }[]): Promise<Result<{ changed: number }>> {
  const user = await requireUser({ can: "money" });
  const list = rows.filter((r) => Number.isInteger(r.fabricId) && r.fabricId > 0 && Number(r.familyPrice) > 0);
  if (!list.length) return fail("Nothing selected");
  if (list.length > 500) return fail("Too many at once — 500 at most");
  const comps = (await getSetting("compositions")).map((c) => c.name);
  const bad = list.find((r) => r.composition && !comps.includes(r.composition));
  if (bad) return fail(`Unknown category "${bad.composition}"`);
  const db = await getDb();
  await db.transaction(async (tx) => {
    for (const r of list) {
      await tx
        .update(schema.fabrics)
        .set({ familyPrice: round2(Number(r.familyPrice)), ...(r.composition ? { composition: r.composition } : {}) })
        .where(eq(schema.fabrics.id, r.fabricId));
    }
    await audit(tx, user, "update", "fabric", null, `Price list: family price on ${list.length} item(s) — ${list.map((r) => `#${r.fabricId} ₹${r.familyPrice}${r.composition ? ` (${r.composition})` : ""}`).slice(0, 40).join(", ")}`);
  });
  revalidatePath("/fabrics");
  revalidatePath("/sales/new");
  return ok({ changed: list.length });
}

/** Price list → items: the lines of an uploaded PDF price list (the page reads them like pasted text). */
export async function readPriceListPdf(form: FormData): Promise<Result<string>> {
  await requireUser({ can: "money" });
  const file = form.get("file");
  if (!(file instanceof File)) return fail("Choose the PDF");
  if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") return fail("Only a PDF file — for a photo, type or paste the list");
  if (file.size > 5 * 1024 * 1024) return fail("PDF is too large (max 5 MB)");
  try {
    const { pdfLines } = await import("@/lib/pdf-lines");
    const lines = await pdfLines(new Uint8Array(await file.arrayBuffer()));
    if (!lines.length) return fail("No text in this PDF (it may be a scanned photo) — type or paste the list instead");
    return ok(lines.join("\n"));
  } catch {
    return fail("This PDF could not be read — type or paste the list instead");
  }
}

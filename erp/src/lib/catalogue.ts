import "server-only";
import { and, asc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import { getDb, schema } from "./db";

/**
 * Supplier swatch catalogue (no stock — enquiry only). Images live in a separate media store (Cloudflare R2 or any
 * static host); CATALOGUE_MEDIA_URL is its public base URL. Without it the review screen shows no pictures.
 */
export function mediaUrl(key: string | null | undefined) {
  const base = (process.env.CATALOGUE_MEDIA_URL ?? "").replace(/\/$/, "");
  return key && base ? `${base}/${key.split("/").map(encodeURIComponent).join("/")}` : null;
}
export const mediaConfigured = () => !!process.env.CATALOGUE_MEDIA_URL;

export const REVIEW_STATUSES = ["pending", "approved", "rejected"] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];
export const IDENTIFIER_TYPES = ["confirmed_fabric_code", "pending_identifier", "swatch_number_only", "unlabelled"] as const;
export const IDENTIFIER_LABEL: Record<string, { en: string; ml: string }> = {
  confirmed_fabric_code: { en: "Confirmed fabric code", ml: "ഉറപ്പായ കോഡ്" },
  pending_identifier: { en: "Identifier — supplier to confirm", ml: "കോഡ് ഉറപ്പാക്കാനുണ്ട്" },
  swatch_number_only: { en: "Swatch number only", ml: "സ്വാച്ച് നമ്പർ മാത്രം" },
  unlabelled: { en: "Unlabelled", ml: "ലേബൽ ഇല്ല" },
};
export const FLAG_LABEL: Record<string, string> = {
  recropped: "Re-cut from the original PDF",
  source_glare: "Glare on the original scan",
  crop_review_poor: "Crop may miss the fabric",
  crop_review_partial: "Crop partly off the fabric",
  same_image_two_codes: "Same picture as another code",
  duplicate_review: "Code printed twice — supplier to clarify",
  identifier_float_fixed: "Number tidied (1.0 → 1)",
};

export type CatalogueFilter = { version?: number; type?: string; status?: string; flag?: string; q?: string; page?: number };
export const PAGE_SIZE = 48;

function where(f: CatalogueFilter) {
  const t = schema.catalogueItems;
  const w: SQL[] = [];
  if (f.version) w.push(eq(t.versionId, f.version));
  if (f.type && (IDENTIFIER_TYPES as readonly string[]).includes(f.type)) w.push(eq(t.identifierType, f.type));
  if (f.status && (REVIEW_STATUSES as readonly string[]).includes(f.status)) w.push(eq(t.reviewStatus, f.status));
  if (f.flag === "any") w.push(sql`jsonb_array_length(${t.reviewFlags}) > 0`);
  else if (f.flag) w.push(sql`${t.reviewFlags} ? ${f.flag}`);
  if (f.q?.trim()) {
    const q = `%${f.q.trim()}%`;
    w.push(or(ilike(t.printedIdentifier, q), ilike(t.recordId, q), ilike(t.collectionName, q))!);
  }
  return w.length ? and(...w) : undefined;
}

/** One page of swatches for the review screen, with the filter's totals. */
export async function catalogueList(f: CatalogueFilter) {
  const db = await getDb();
  const t = schema.catalogueItems;
  const v = schema.catalogueVersions;
  const page = Math.max(1, f.page ?? 1);
  const w = where(f);
  const [rows, [{ n }]] = await Promise.all([
    db
      .select({
        id: t.id,
        recordId: t.recordId,
        identifier: t.printedIdentifier,
        identifierType: t.identifierType,
        collection: t.collectionName,
        page: t.sourcePage,
        imageKey: t.imageKey,
        thumbKey: t.thumbKey,
        imageSource: t.imageSource,
        handoverKey: t.handoverImageKey,
        pageKey: t.pageKey,
        flags: t.reviewFlags,
        status: t.reviewStatus,
        note: t.reviewNote,
        reviewedBy: t.reviewedBy,
        reviewedAt: t.reviewedAt,
        publication: t.publicationStatus,
        supplier: v.supplierName,
        sourcePdf: v.sourcePdf,
        versionLabel: v.versionLabel,
        pdfKey: v.pdfKey,
      })
      .from(t)
      .innerJoin(v, eq(v.id, t.versionId))
      .where(w)
      .orderBy(asc(t.recordId))
      .limit(PAGE_SIZE)
      .offset((page - 1) * PAGE_SIZE),
    db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(t).where(w),
  ]);
  return {
    total: n,
    page,
    pages: Math.max(1, Math.ceil(n / PAGE_SIZE)),
    rows: rows.map((r) => ({
      ...r,
      reviewedAt: r.reviewedAt ? new Date(r.reviewedAt).toISOString() : null,
      thumb: mediaUrl(r.thumbKey),
      image: mediaUrl(r.imageKey),
      handover: r.imageSource === "recrop" ? mediaUrl(r.handoverKey) : null,
      pageImage: mediaUrl(r.pageKey),
      pdf: r.pdfKey ? `${mediaUrl(r.pdfKey)}#page=${r.page}` : null,
    })),
  };
}
export type CatalogueRow = Awaited<ReturnType<typeof catalogueList>>["rows"][number];

/** Counts for the summary: by review status and by identifier type, and the catalogue versions for the filter. */
export async function catalogueSummary() {
  const db = await getDb();
  const t = schema.catalogueItems;
  const v = schema.catalogueVersions;
  const [byStatus, byType, versions, [pub], [pend]] = await Promise.all([
    db.select({ k: t.reviewStatus, n: sql<number>`count(*)`.mapWith(Number) }).from(t).groupBy(t.reviewStatus),
    db.select({ k: t.identifierType, n: sql<number>`count(*)`.mapWith(Number) }).from(t).groupBy(t.identifierType),
    db
      .select({ id: v.id, supplier: v.supplierName, sourcePdf: v.sourcePdf, label: v.versionLabel, n: sql<number>`count(${t.id})`.mapWith(Number) })
      .from(v)
      .leftJoin(t, eq(t.versionId, v.id))
      .groupBy(v.id)
      .orderBy(asc(v.sourcePdf)),
    db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(t).where(eq(t.publicationStatus, "published")),
    db.select({ n: sql<number>`count(*)`.mapWith(Number) }).from(schema.catalogueSourcePending),
  ]);
  return {
    status: Object.fromEntries(byStatus.map((r) => [r.k, r.n])) as Record<string, number>,
    type: Object.fromEntries(byType.map((r) => [r.k, r.n])) as Record<string, number>,
    versions,
    published: pub.n,
    sourcePending: pend.n,
  };
}

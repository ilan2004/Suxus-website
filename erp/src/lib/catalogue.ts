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

/* ------------------------------------------------------------------------------------------------------------------
 * Public fabric catalogue (shop website). Swatches customers may browse: not rejected on the review screen, with a
 * clean picture re-cut to that one swatch (a handover crop can show the neighbouring swatch too; a crop the data check
 * flagged is hidden until a person approves it), never unlabelled. No supplier,
 * PDF, page or review details leave the ERP — only a reference (SX-…), the printed number, a neutral range name and
 * a category. The second copy of the MINI HUB catalogue is shown once.
 * ---------------------------------------------------------------------------------------------------------------- */
export type PublicSwatch = { ref: string; no: string | null; range: string; category: string; thumb: string; image: string; plain: boolean };
/** colour cards: every swatch is a plain (solid colour) cloth — the website says so, because the close-up can make the
 *  weave look like a pattern */
const PLAIN_BOOKS = /INOX|GWALIOR|SPARSH|MUKESH|PARTYWEAR|QMAX|FOREVER|MAFATLAL|BALENO|THAI COTTON|HOTSPUN|SAGAR|VISTARA|SANGAM/i;
/** books with stripes or checks — never called plain, even when the brand (QMAX) is a colour-card brand */
const PATTERN_BOOKS = /STRIPES|CHECKS/i;

const HIDE_FLAGS = ["crop_review_poor", "crop_review_partial", "same_image_two_codes", "duplicate_review"];
/** catalogues whose handover pictures carry a printed caption with the supplier's name — only their re-cut pictures
 *  (cut again from the PDF page, no caption) are shown */
const CAPTIONED = /GWALIOR|DARSHAN VALJI|MUKESH UNIFORMS-2|SPARSH/i;
/** the order the website shows the categories in */
/** catalogues whose pictures show a black-and-white copy rather than the cloth — kept off the website
 *  (INOX and DORIAN GREY were here until Sahim rescanned them; their rescans are clean and shown) */
const NOT_PUBLIC = /(?!)/;
const CATEGORY_ORDER = ["School uniforms", "Shirting", "Suiting", "Uniform colours"];
/** supplier and catalogue names never shown to customers */
const SUPPLIER_WORDS = /\b(shree\s+uniforms?|gwalior|mukesh\s+uniforms?|sparsh[-\s]?fab|darshan\s+valji|fast\s+track|mini\s+hub|mini\s+express|qmax|mafatlal|forever|beavor|beovar|sangam|sagar|wocky\s+tocky)\b/gi;

export function publicCategory(sourcePdf: string, range: string) {
  const p = sourcePdf.toUpperCase();
  if (p.includes("FAST TRACK")) return "School uniforms";
  if (p.includes("GWALIOR") || p.includes("SPARSH") || (p.includes("MUKESH") && !p.includes("-2"))) return "Uniform colours";
  if (p.includes("MINI HUB")) return /suiting|lycra|polywool|woolmark|jacquard/i.test(range) ? "Suiting" : "Shirting";
  if (/MAFATLAL|SUITINGS|SANGAM|WOCKY TOCKY|BEOVAR 1/.test(p)) return "Suiting";
  return "Shirting";
}

export function publicRange(name: string | null) {
  let s = (name ?? "").replace(/\(collection not specified\)/i, "").replace(/—\s*mixed branded ranges/i, "").replace(/\/\s*mixed sub-series/i, "");
  if (/colour (palette|card|swatch card)/i.test(s)) s = /palette/i.test(s) ? "Colour palette" : "Colour card";
  s = s.replace(SUPPLIER_WORDS, "").replace(/^[\s—–-]+|[\s—–-]+$/g, "").replace(/\s{2,}/g, " ").trim();
  if (s && s === s.toUpperCase()) s = s.toLowerCase().replace(/(^|[\s/-])([a-z])/g, (_, a, b) => a + b.toUpperCase());
  return s || "Fabric range";
}

export async function publicCatalogue(): Promise<PublicSwatch[]> {
  const db = await getDb();
  const t = schema.catalogueItems;
  const v = schema.catalogueVersions;
  const rows = await db
    .select({
      ref: t.recordId,
      no: t.printedIdentifier,
      collection: t.collectionName,
      flags: t.reviewFlags,
      status: t.reviewStatus,
      thumbKey: t.thumbKey,
      imageKey: t.imageKey,
      imageSource: t.imageSource,
      sourcePdf: v.sourcePdf,
    })
    .from(t)
    .innerJoin(v, eq(v.id, t.versionId))
    .where(and(sql`${t.reviewStatus} <> 'rejected'`, sql`${t.identifierType} <> 'unlabelled'`))
    .orderBy(asc(t.recordId));
  const seen = new Set<string>();
  const out: PublicSwatch[] = [];
  for (const r of rows) {
    if (r.status !== "approved" && (r.flags ?? []).some((f) => HIDE_FLAGS.includes(f))) continue;
    if (NOT_PUBLIC.test(r.sourcePdf) || (r.imageSource !== "recrop" && CAPTIONED.test(r.sourcePdf))) continue;
    // one number, one colour: only pictures re-cut to the swatch itself (or approved by a person) go on the website
    if (r.status !== "approved" && r.imageSource !== "recrop") continue;
    const thumb = mediaUrl(r.thumbKey);
    const image = mediaUrl(r.imageKey);
    if (!thumb || !image) continue;
    // MINI HUB came as two versions of the same catalogue: one card per range + number
    const book = /MINI HUB/i.test(r.sourcePdf) ? "MINI HUB" : r.sourcePdf;
    const key = `${book}|${r.collection ?? ""}|${r.no ?? r.ref}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const range = publicRange(r.collection);
    out.push({ ref: r.ref, no: r.no, range, category: publicCategory(r.sourcePdf, r.collection ?? ""), thumb, image, plain: PLAIN_BOOKS.test(r.sourcePdf) && !PATTERN_BOOKS.test(r.sourcePdf) });
  }
  const rank = (c: string) => (CATEGORY_ORDER.indexOf(c) + 1 || 99);
  return out.sort((a, b) => rank(a.category) - rank(b.category) || a.range.localeCompare(b.range) || a.ref.localeCompare(b.ref));
}

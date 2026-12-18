import "server-only";
import crypto from "node:crypto";
import path from "node:path";
import { eq, inArray } from "drizzle-orm";
import { getDb, schema } from "./db";

/**
 * Photo storage — in our own database on the VPS (table stored_files), served by /api/uploads.
 * Browsers upload each file with a short-lived signed link (PUT /api/uploads?path=…&exp=…&sig=…); the public link is
 * /api/uploads?path=… (cached by the CDN for a year — a path never changes its content).
 *
 * Older photos were in Supabase Storage (public bucket "fabric-photos"). Their links still work while they are being
 * moved (Settings → Fabric photos → Move photos), and are still accepted when a fabric is saved.
 */
export const BUCKET = "fabric-photos";
export const PUBLIC_BASE = "/api/uploads?path=";
/** Only for the try-on reading a photo of a fabric saved in local development before this change. */
export const LOCAL_DIR = path.join(process.cwd(), ".data", "uploads");

/** fabrics/2026-12/<uuid>.webp, …-thumb.webp, …-orig.webp */
export const PATH_RE = /^fabrics\/\d{4}-\d{2}\/[a-f0-9-]+(-thumb|-orig)?\.(webp|jpg)$/;
/** Supplier bill photos / PDFs (Scan bill): bills/2026-12/<uuid>.jpg — served only to signed-in users by /api/bill-files. */
export const BILL_PATH_RE = /^bills\/\d{4}-\d{2}\/[a-f0-9-]+\.(jpg|png|webp|pdf)$/;
export const billMime = (p: string) => (p.endsWith(".pdf") ? "application/pdf" : p.endsWith(".png") ? "image/png" : p.endsWith(".webp") ? "image/webp" : "image/jpeg");
/** The file really is what its name says (first bytes). */
export function looksLike(p: string, b: Buffer) {
  if (p.endsWith(".pdf")) return b.subarray(0, 5).toString("latin1") === "%PDF-";
  if (p.endsWith(".png")) return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
  if (p.endsWith(".webp")) return b.subarray(0, 4).toString("latin1") === "RIFF" && b.subarray(8, 12).toString("latin1") === "WEBP";
  return b[0] === 0xff && b[1] === 0xd8;
}

/** An old Supabase Storage link → its path in the bucket (null for anything else). */
const SUPABASE_RE =
  /^https:\/\/[a-z0-9]+\.supabase\.co\/storage\/v1\/object\/public\/fabric-photos\/(fabrics\/\d{4}-\d{2}\/[a-f0-9-]+(?:-thumb|-orig)?\.(?:webp|jpg))$/;
export const supabasePath = (url: string) => url.match(SUPABASE_RE)?.[1] ?? null;
export const isSupabaseUrl = (url: string) => !!supabasePath(url);
/** Our link for a stored path. */
export const ourUrl = (p: string) => `${PUBLIC_BASE}${p}`;
/** Our link → its stored path (null for anything else). */
export function ourPath(url: string) {
  if (!url.startsWith(PUBLIC_BASE)) return null;
  const p = url.slice(PUBLIC_BASE.length);
  return PATH_RE.test(p) ? p : null;
}

export type StorageMode = "db" | "off";
/** Photos are always available now: the database is the storage. */
export function storageMode(): StorageMode {
  return "db";
}

/** True when the URL points into our photo storage (so clients cannot save arbitrary links) — ours or an old Supabase one. */
export function isOurPhotoUrl(url: string) {
  return !!ourPath(url) || isSupabaseUrl(url);
}

const secret = () => process.env.ERP_SECRET || "suxus-dev-secret-change-me";
const sign = (p: string, exp: number) => crypto.createHmac("sha256", secret()).update(`${p}.${exp}`).digest("hex").slice(0, 32);

export function verifyUploadSig(p: string, exp: string | null, sig: string | null) {
  const e = Number(exp);
  if (!sig || !Number.isFinite(e) || e < Date.now()) return false;
  const want = sign(p, e);
  return sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
}

export type UploadTarget = { uploadUrl: string; publicUrl: string; contentType: string };

/** Signed upload links (valid 30 minutes) for one photo + its thumbnail (+ the original with the scale card). */
export async function createUploadTargets(
  ext: "webp" | "jpg",
  withOriginal = false,
): Promise<{ photo: UploadTarget; thumb: UploadTarget; original?: UploadTarget }> {
  const month = new Date().toISOString().slice(0, 7);
  const id = crypto.randomUUID();
  const contentType = ext === "webp" ? "image/webp" : "image/jpeg";
  // original = the photo WITH the scale card (measurement only; the customer-facing photo has the card cropped out)
  const paths = { photo: `fabrics/${month}/${id}.${ext}`, thumb: `fabrics/${month}/${id}-thumb.${ext}`, original: `fabrics/${month}/${id}-orig.${ext}` };
  const exp = Date.now() + 30 * 60_000;
  const t = (p: string): UploadTarget => ({ uploadUrl: `/api/uploads?path=${p}&exp=${exp}&sig=${sign(p, exp)}`, publicUrl: ourUrl(p), contentType });
  return { photo: t(paths.photo), thumb: t(paths.thumb), ...(withOriginal ? { original: t(paths.original) } : {}) };
}

export const contentTypeOf = (p: string) => (p.endsWith(".webp") ? "image/webp" : "image/jpeg");

export async function saveFile(p: string, data: Buffer, contentType = contentTypeOf(p)) {
  const db = await getDb();
  await db
    .insert(schema.storedFiles)
    .values({ path: p, contentType, size: data.length, data })
    .onConflictDoUpdate({ target: schema.storedFiles.path, set: { contentType, size: data.length, data } });
}

export async function readFile(p: string) {
  const db = await getDb();
  const [f] = await db
    .select({ data: schema.storedFiles.data, contentType: schema.storedFiles.contentType })
    .from(schema.storedFiles)
    .where(eq(schema.storedFiles.path, p));
  return f ?? null;
}

/** Deletes stored files by their links (ours; old Supabase ones are left where they are). */
export async function deletePhotos(urls: string[]) {
  const paths = urls.map(ourPath).filter((p): p is string => !!p);
  if (!paths.length) return;
  const db = await getDb();
  await db.delete(schema.storedFiles).where(inArray(schema.storedFiles.path, paths));
}

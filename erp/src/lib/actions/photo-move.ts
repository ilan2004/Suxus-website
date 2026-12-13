"use server";
import { revalidatePath } from "next/cache";
import { eq, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { ourUrl, saveFile, supabasePath } from "@/lib/storage";
import { fail, ok, type Result } from "./util";

/**
 * Moving the fabric photos from Supabase Storage into our own storage (database on the VPS), a few fabrics at a time:
 * each file is copied, then the fabric's links are changed to ours. Supabase keeps its copy (nothing is deleted there),
 * so a failed copy loses nothing — that link simply stays as it was.
 */
const LIKE = "%supabase.co/storage/%";
const fabricHas = sql`(${schema.fabrics.photoUrls}::text like ${LIKE} or ${schema.fabrics.thumbUrls}::text like ${LIKE} or ${schema.fabrics.photoOriginalUrls}::text like ${LIKE} or coalesce(${schema.fabrics.thumbnailUrl}, '') like ${LIKE})`;
const logHas = sql`(coalesce(${schema.fabricPhotoLog.photoUrl}, '') like ${LIKE} or coalesce(${schema.fabricPhotoLog.originalUrl}, '') like ${LIKE})`;

/** Fabrics (and photo-log rows) that still have a Supabase link. */
export async function photosLeftOnSupabase(): Promise<{ fabrics: number; logs: number }> {
  await requireUser();
  const db = await getDb();
  const [f] = await db
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(schema.fabrics)
    .where(fabricHas);
  const [l] = await db
    .select({ n: sql<number>`count(*)`.mapWith(Number) })
    .from(schema.fabricPhotoLog)
    .where(logHas);
  return { fabrics: f.n, logs: l.n };
}

/** Copy one Supabase file into our storage; the new link, or null when it could not be fetched. */
async function copy(url: string, done: Map<string, string | null>): Promise<string | null> {
  if (done.has(url)) return done.get(url)!;
  const p = supabasePath(url);
  let out: string | null = null;
  if (p) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20_000), cache: "no-store" });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length) {
          await saveFile(p, buf, r.headers.get("content-type")?.startsWith("image/") ? r.headers.get("content-type")! : undefined);
          out = ourUrl(p);
        }
      }
    } catch {
      out = null;
    }
  }
  done.set(url, out);
  return out;
}

/**
 * One batch: up to 6 fabrics and 40 photo-log rows. `skip` = fabric / log ids that failed in an earlier batch (so the
 * loop moves on). Owner / partner only.
 */
export async function movePhotosBatch(skip: {
  fabrics: number[];
  logs: number[];
}): Promise<Result<{ moved: number; failedFabrics: number[]; failedLogs: number[]; failed: string[]; left: { fabrics: number; logs: number } }>> {
  const user = await requireUser({ can: "delete" });
  const db = await getDb();
  const done = new Map<string, string | null>();
  const failed: string[] = [];
  const failedFabrics: number[] = [];
  const failedLogs: number[] = [];
  let moved = 0;
  const swap = async (u: string | null) => {
    if (!u || !supabasePath(u)) return u;
    const n = await copy(u, done);
    if (n) return n;
    failed.push(u);
    return u;
  };
  try {
    const fabrics = await db
      .select({
        id: schema.fabrics.id,
        code: schema.fabrics.code,
        photoUrls: schema.fabrics.photoUrls,
        thumbUrls: schema.fabrics.thumbUrls,
        photoOriginalUrls: schema.fabrics.photoOriginalUrls,
        thumbnailUrl: schema.fabrics.thumbnailUrl,
      })
      .from(schema.fabrics)
      .where(skip.fabrics.length ? sql`${fabricHas} and ${schema.fabrics.id} not in ${skip.fabrics}` : fabricHas)
      .orderBy(schema.fabrics.id)
      .limit(6);
    for (const f of fabrics) {
      const before = failed.length;
      const photoUrls = (await Promise.all(f.photoUrls.map(swap))) as string[];
      const thumbUrls = (await Promise.all(f.thumbUrls.map(swap))) as string[];
      const photoOriginalUrls = await Promise.all(f.photoOriginalUrls.map(swap));
      const thumbnailUrl = await swap(f.thumbnailUrl);
      await db.update(schema.fabrics).set({ photoUrls, thumbUrls, photoOriginalUrls, thumbnailUrl }).where(eq(schema.fabrics.id, f.id));
      if (failed.length > before) failedFabrics.push(f.id);
      else moved++;
    }
    const logs = await db
      .select({ id: schema.fabricPhotoLog.id, photoUrl: schema.fabricPhotoLog.photoUrl, originalUrl: schema.fabricPhotoLog.originalUrl })
      .from(schema.fabricPhotoLog)
      .where(skip.logs.length ? sql`${logHas} and ${schema.fabricPhotoLog.id} not in ${skip.logs}` : logHas)
      .orderBy(schema.fabricPhotoLog.id)
      .limit(40);
    for (const l of logs) {
      const before = failed.length;
      await db
        .update(schema.fabricPhotoLog)
        .set({ photoUrl: await swap(l.photoUrl), originalUrl: await swap(l.originalUrl) })
        .where(eq(schema.fabricPhotoLog.id, l.id));
      if (failed.length > before) failedLogs.push(l.id);
      else moved++;
    }
    if (fabrics.length)
      await audit(
        db,
        user,
        "update",
        "fabric",
        fabrics.map((f) => f.code).join(", "),
        `photos moved to our storage (${fabrics.length - failedFabrics.length} of ${fabrics.length})`,
      );
  } catch (e) {
    return fail(`Moving photos stopped: ${(e as Error).message}`);
  }
  revalidatePath("/fabrics");
  revalidatePath("/settings");
  return ok({ moved, failedFabrics, failedLogs, failed: [...new Set(failed)], left: await photosLeftOnSupabase() });
}

/** How many files are in our storage now (for the Settings card). */
export async function storedFileCount(): Promise<{ files: number; mb: number }> {
  await requireUser();
  const db = await getDb();
  const [r] = await db
    .select({ n: sql<number>`count(*)`.mapWith(Number), b: sql<number>`coalesce(sum(${schema.storedFiles.size}),0)`.mapWith(Number) })
    .from(schema.storedFiles);
  return { files: r.n, mb: Math.round((r.b / 1024 / 1024) * 10) / 10 };
}

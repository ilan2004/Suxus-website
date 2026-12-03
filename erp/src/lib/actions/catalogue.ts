"use server";

import { revalidatePath } from "next/cache";
import { and, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { can } from "@/lib/permissions";
import { features } from "@/lib/db/features";
import { fail, ok, type Result } from "./util";

const Input = z.object({
  ids: z.array(z.number().int().positive()).min(1).max(200),
  status: z.enum(["pending", "approved", "rejected"]),
  note: z.string().trim().max(300).optional(),
});

/**
 * Swatch Review: approve / reject / back to pending — the owner only. Approving needs a picture, a printed identifier
 * and a picture no other approved swatch uses (no duplicate image mapping; the database index enforces it too);
 * a picture with glare on the original scan waits for a better one.
 * The website follows the review: rejected swatches leave it, approved ones are always shown (see publicCatalogue).
 */
export async function setSwatchReview(input: z.input<typeof Input>): Promise<Result<{ changed: number; skipped: string[] }>> {
  const user = await requireUser();
  if (!can(user.role, "settings")) return fail("Only the owner can approve or reject swatches");
  if (!(await features()).catalogue) return fail("Update the database first (migration 0038)");
  const parsed = Input.safeParse(input);
  if (!parsed.success) return fail("Invalid request");
  const { ids, status, note } = parsed.data;
  if (status === "rejected" && !note) return fail("Write why it is rejected (wrong fabric, two fabrics, unclear …)");
  const db = await getDb();
  const t = schema.catalogueItems;
  const rows = await db.select({ id: t.id, recordId: t.recordId, identifier: t.printedIdentifier, type: t.identifierType, sha: t.imageSha256, imageKey: t.imageKey, status: t.reviewStatus, flags: t.reviewFlags }).from(t).where(inArray(t.id, ids));
  const skipped: string[] = [];
  let changed = 0;
  try {
    await db.transaction(async (tx) => {
      for (const r of rows) {
        if (status === "approved") {
          if (!r.imageKey || !r.sha) { skipped.push(`${r.recordId}: no picture`); continue; }
          if (r.type === "unlabelled" || !r.identifier) { skipped.push(`${r.recordId}: no printed identifier`); continue; }
          // owner's rule: a swatch whose scan has glare stays pending until the supplier sends a better picture
          // (a new picture comes in through the import, which drops the flag)
          if ((r.flags ?? []).includes("source_glare")) { skipped.push(`${r.recordId}: glare on the scan — waiting for a better picture from the supplier`); continue; }
          const [other] = await tx.select({ recordId: t.recordId }).from(t).where(and(eq(t.imageSha256, r.sha), eq(t.reviewStatus, "approved"), ne(t.id, r.id))).limit(1);
          if (other) { skipped.push(`${r.recordId}: same picture is already approved for ${other.recordId}`); continue; }
        }
        await tx
          .update(t)
          .set({ reviewStatus: status, reviewNote: status === "pending" ? null : (note ?? null), reviewedBy: status === "pending" ? null : user.name, reviewedAt: status === "pending" ? null : new Date(), updatedAt: new Date() })
          .where(eq(t.id, r.id));
        changed++;
      }
      if (changed) await audit(tx, user, "update", "catalogue-review", rows[0].id, `${status} ${changed} swatch(es)${note ? ` — ${note}` : ""}`);
    });
  } catch (e) {
    if (/catalogue_items_approved_image_idx/.test(String((e as { message?: string }).message) + String((e as { cause?: { message?: string } }).cause?.message ?? ""))) return fail("That picture is already approved for another swatch");
    throw e;
  }
  revalidatePath("/catalogue");
  return ok({ changed, skipped });
}

"use server";
import { revalidatePath } from "next/cache";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { round2 } from "@/lib/utils";
import { fail, ok, optText, reqDate, zodError, type Result } from "./util";

const EntryInput = z.object({
  date: reqDate,
  kind: z.enum(["opening", "purchase", "adjust"]),
  cones: z.coerce
    .number<number>()
    .refine((n) => n !== 0, "Enter the number of cones")
    .refine((n) => Math.abs(n) <= 100000, "Too many"),
  rate: z.coerce.number<number>().min(0).optional().nullable(),
  supplier: optText,
  remarks: optText,
});
export type ThreadEntryInput = z.input<typeof EntryInput>;

/** Opening count, cones bought, or a correction (+ / −, with a reason). */
export async function addThreadEntry(input: ThreadEntryInput): Promise<Result<null>> {
  const user = await requireUser();
  const parsed = EntryInput.safeParse(input);
  if (!parsed.success) return fail(zodError(parsed.error));
  const d = parsed.data;
  if (d.kind !== "adjust" && d.cones < 0) return fail("Cones received cannot be minus — use Correction");
  if (d.kind === "adjust" && !d.remarks) return fail("Write the reason for the correction");
  const db = await getDb();
  const [row] = await db
    .insert(schema.threadEntries)
    .values({
      date: d.date,
      kind: d.kind,
      cones: round2(d.cones),
      rate: d.rate == null ? null : round2(d.rate),
      supplier: d.supplier ?? null,
      remarks: d.remarks ?? null,
      createdBy: user.name,
    })
    .returning({ id: schema.threadEntries.id });
  await audit(db, user, "create", "thread", row.id, `${d.kind} ${d.cones} cones${d.remarks ? ` — ${d.remarks}` : ""}`);
  revalidatePath("/thread");
  return ok(null);
}

/** Owner / Partner: delete a wrong entry. */
export async function deleteThreadEntry(id: number): Promise<Result<null>> {
  const user = await requireUser({ can: "delete" });
  const db = await getDb();
  const [gone] = await db.delete(schema.threadEntries).where(eq(schema.threadEntries.id, id)).returning();
  if (!gone) return fail("Already deleted");
  await audit(db, user, "delete", "thread", id, `${gone.kind} ${gone.cones} cones (${gone.date})`);
  revalidatePath("/thread");
  return ok(null);
}

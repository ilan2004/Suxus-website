"use server";

import { revalidatePath } from "next/cache";
import { and, eq, isNull } from "drizzle-orm";
import { audit } from "@/lib/audit";
import { requireUser } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { can } from "@/lib/permissions";
import { fail, ok, type Result } from "./util";

/** Lets one of the owner's own connections prepare entry drafts, or stops it. Drafts count only after Approve. */
export async function setDrafting(id: number, on: boolean): Promise<Result<null>> {
  const user = await requireUser({ can: "money" });
  const db = await getDb();
  const T = schema.mcpConnections;
  const [row] = await db.update(T).set({ canDraft: on }).where(and(eq(T.id, id), eq(T.staffId, user.id), isNull(T.revokedAt))).returning({ app: T.appName });
  if (!row) return fail("This connection has ended, or is not yours");
  await audit(db, user, "update", "mcp_connection", id, `${row.app}: drafts ${on ? "on" : "off"}`);
  revalidatePath("/connect-ai");
  return ok(null);
}

/** Ends an AI app's connection at once. Anyone may end their own; the Owner may end anyone's. */
export async function disconnectApp(id: number): Promise<Result<null>> {
  const user = await requireUser();
  const db = await getDb();
  const T = schema.mcpConnections;
  const [row] = await db
    .update(T)
    .set({ revokedAt: new Date() })
    .where(and(eq(T.id, id), isNull(T.revokedAt), can(user.role, "users") ? undefined : eq(T.staffId, user.id)))
    .returning({ app: T.appName });
  if (!row) return fail("This connection has already ended");
  await audit(db, user, "delete", "mcp_connection", id, `Disconnected ${row.app}`);
  revalidatePath("/connect-ai");
  return ok(null);
}

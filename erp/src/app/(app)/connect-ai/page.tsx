import { headers } from "next/headers";
import { and, desc, eq, gt, isNotNull, isNull } from "drizzle-orm";
import { requireUser } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { baseUrl, mcpUrl } from "@/lib/mcp/oauth";
import { can, ROLE_LABEL } from "@/lib/permissions";
import { PageHeader } from "@/components/app/page-header";
import { ConnectView } from "./connect-view";

export const metadata = { title: "Connect Claude / ChatGPT" };

export default async function ConnectAiPage() {
  const user = await requireUser();
  const T = schema.mcpConnections;
  const S = schema.staff;
  const everyone = can(user.role, "users");
  const rows = await (await getDb())
    .select({ id: T.id, staffId: T.staffId, canDraft: T.canDraft, app: T.appName, who: S.name, createdAt: T.createdAt, lastUsedAt: T.lastUsedAt })
    .from(T)
    // a PIN reset or role change ends a connection without touching its row
    .innerJoin(S, and(eq(S.id, T.staffId), eq(S.sessionVersion, T.sessionVersion), eq(S.status, "Active")))
    .where(and(isNull(T.revokedAt), isNotNull(T.refreshHash), gt(T.refreshExpiresAt, new Date()), everyone ? undefined : eq(T.staffId, user.id)))
    .orderBy(desc(T.id));
  return (
    <>
      <PageHeader title="Connect Claude / ChatGPT" ml="AI ബന്ധിപ്പിക്കുക" description={`Ask Claude or ChatGPT about the shop in your own words. It reads what your login can see (${ROLE_LABEL[user.role]}). It cannot change anything; the owner can let it prepare entries, which count only after Approve.`} />
      <ConnectView url={mcpUrl(baseUrl(await headers()))} everyone={everyone} rows={rows.map(({ staffId, ...r }) => ({ ...r, /** null = no switch: not yours, or your role has no money side */ canDraft: staffId === user.id && can(user.role, "money") ? r.canDraft : null, createdAt: r.createdAt.toISOString(), lastUsedAt: r.lastUsedAt?.toISOString() ?? null }))} />
    </>
  );
}

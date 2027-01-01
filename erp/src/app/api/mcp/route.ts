import { createMcpHandler } from "@modelcontextprotocol/server";
import { baseUrl, SCOPE, userOfToken, type McpUser } from "@/lib/mcp/oauth";
import { erpServer } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The ERP for AI apps (Model Context Protocol): only what the connected person's role may see. It reads; a connection the
 * owner switched on may also prepare entry drafts, which a person approves in the ERP. */
const mcp = createMcpHandler(
  ({ authInfo }) => {
    const x = authInfo?.extra as { user: McpUser; base: string } | undefined;
    if (!x) throw new Error("not signed in");
    return erpServer(x.user, x.base);
  },
  { onerror: (e) => console.error("[mcp]", e.message) },
);

async function handle(req: Request) {
  const base = baseUrl(req.headers);
  const token = /^Bearer (\S+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  const user = token ? await userOfToken(token) : null;
  if (!user)
    return Response.json(
      { error: token ? "invalid_token" : "unauthorized" },
      { status: 401, headers: { "WWW-Authenticate": `Bearer ${token ? 'error="invalid_token", ' : ""}resource_metadata="${base}/.well-known/oauth-protected-resource/api/mcp", scope="${SCOPE}"`, "Cache-Control": "no-store" } },
    );
  return mcp.fetch(req, { authInfo: { token: token!, clientId: user.clientId, scopes: [SCOPE], extra: { user, base } } });
}

export { handle as GET, handle as POST, handle as DELETE };

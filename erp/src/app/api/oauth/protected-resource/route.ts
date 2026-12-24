import { baseUrl, mcpUrl, SCOPE } from "@/lib/mcp/oauth";

export const dynamic = "force-dynamic";

/** /.well-known/oauth-protected-resource (RFC 9728): where an AI app signs in for /api/mcp. */
export function GET(req: Request) {
  const base = baseUrl(req.headers);
  return Response.json({ resource: mcpUrl(base), authorization_servers: [base], scopes_supported: [SCOPE], bearer_methods_supported: ["header"], resource_name: "SUXUS ERP" });
}

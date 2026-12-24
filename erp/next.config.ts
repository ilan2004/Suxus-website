import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // This app lives in /erp inside the website repo — keep tracing scoped to it.
  outputFileTracingRoot: __dirname,
  turbopack: { root: __dirname },
  serverExternalPackages: ["@electric-sql/pglite", "exceljs", "pdfkit"],
  // Job slip PDF: the Malayalam font it embeds is read from disk at runtime
  // Try-on: the watermark is read from disk at runtime
  outputFileTracingIncludes: { "/**": ["./drizzle/**/*"], "/j/**": ["./assets/fonts/**/*"], "/api/tryon/**": ["./assets/tryon-watermark.png"] },
  // AI apps (MCP): the addresses where Claude / ChatGPT look for how to sign in
  async rewrites() {
    return [
      { source: "/.well-known/oauth-protected-resource/:path*", destination: "/api/oauth/protected-resource" },
      { source: "/.well-known/oauth-authorization-server", destination: "/api/oauth/server-metadata" },
    ];
  },
  // the "Allow" screen must never be shown inside another site
  async headers() {
    return [{ source: "/oauth/:path*", headers: [{ key: "X-Frame-Options", value: "DENY" }, { key: "Content-Security-Policy", value: "frame-ancestors 'none'" }, { key: "Referrer-Policy", value: "no-referrer" }] }];
  },
};

export default nextConfig;

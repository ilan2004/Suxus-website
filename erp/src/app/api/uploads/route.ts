import { NextResponse, type NextRequest } from "next/server";
import { PATH_RE, contentTypeOf, readFile, saveFile, verifyUploadSig } from "@/lib/storage";

export const dynamic = "force-dynamic";

/** Fabric photos, stored in our database (VPS). GET is public (the links are long random ids); PUT needs a signed link. */
const pathOf = (req: NextRequest) => {
  const p = req.nextUrl.searchParams.get("path");
  return p && PATH_RE.test(p) ? p : null;
};

export async function GET(req: NextRequest) {
  const p = pathOf(req);
  if (!p) return new NextResponse("Bad path", { status: 400 });
  const f = await readFile(p);
  if (!f) return new NextResponse("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });
  // a path never changes its content — browsers and the CDN keep it for a year
  return new NextResponse(new Uint8Array(f.data), {
    headers: { "Content-Type": f.contentType, "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable", "Access-Control-Allow-Origin": "*" },
  });
}

export async function PUT(req: NextRequest) {
  const p = pathOf(req);
  if (!p || !verifyUploadSig(p, req.nextUrl.searchParams.get("exp"), req.nextUrl.searchParams.get("sig")))
    return new NextResponse("Bad signature", { status: 403 });
  const buf = Buffer.from(await req.arrayBuffer());
  if (!buf.length) return new NextResponse("Empty", { status: 400 });
  if (buf.length > 3 * 1024 * 1024) return new NextResponse("Too large", { status: 413 });
  await saveFile(p, buf, contentTypeOf(p));
  return NextResponse.json({ ok: true });
}

import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { BILL_PATH_RE, billMime, looksLike, readFile, saveFile } from "@/lib/storage";

export const dynamic = "force-dynamic";

/**
 * Supplier bill photos / PDFs (Scan bill). Private: only signed-in users can open them, never cached publicly.
 * POST (Owner / Partner): the raw file, ?ext=jpg|png|webp|pdf → { path }. GET ?path=… → the file.
 */
const MAX = 4 * 1024 * 1024;

export async function GET(req: NextRequest) {
  if (!(await getSession())) return new NextResponse("Sign in", { status: 401 });
  const p = req.nextUrl.searchParams.get("path");
  if (!p || !BILL_PATH_RE.test(p)) return new NextResponse("Bad path", { status: 400 });
  const f = await readFile(p);
  if (!f) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(new Uint8Array(f.data), { headers: { "Content-Type": f.contentType, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff" } });
}

export async function POST(req: NextRequest) {
  const s = await getSession();
  if (!s || !can(s.role, "delete")) return new NextResponse("Owner or Partner only", { status: 403 });
  const ext = req.nextUrl.searchParams.get("ext");
  if (ext !== "jpg" && ext !== "png" && ext !== "webp" && ext !== "pdf") return new NextResponse("Photo (JPG / PNG / WebP) or PDF only", { status: 400 });
  const buf = Buffer.from(await req.arrayBuffer());
  if (!buf.length) return new NextResponse("Empty file", { status: 400 });
  if (buf.length > MAX) return new NextResponse("File is larger than 4 MB", { status: 413 });
  const p = `bills/${new Date().toISOString().slice(0, 7)}/${crypto.randomUUID()}.${ext}`;
  if (!looksLike(p, buf)) return new NextResponse("That file is not a real photo / PDF", { status: 400 });
  await saveFile(p, buf, billMime(p));
  return NextResponse.json({ path: p });
}

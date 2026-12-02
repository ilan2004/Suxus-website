import { NextResponse } from "next/server";
import { features } from "@/lib/db/features";
import { mediaConfigured, publicCatalogue } from "@/lib/catalogue";

export const dynamic = "force-dynamic";

const HEADERS = {
  // read by the shop website (suxus.shop) from the visitor's browser; public fields only, no cookies
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET",
  // one cached copy for all visitors (10 min), so the website never loads the database
  "Cache-Control": "public, max-age=120, s-maxage=600, stale-while-revalidate=3600",
};

/**
 * Supplier swatches for the shop website's fabric catalogue (see publicCatalogue): reference, printed number, range,
 * category and picture links. No supplier, catalogue file, cost or review details.
 */
export async function GET() {
  try {
    if (!(await features()).catalogue || !mediaConfigured()) return NextResponse.json({ ok: true, swatches: [] }, { headers: HEADERS });
    const swatches = await publicCatalogue();
    return NextResponse.json({ ok: true, swatches }, { headers: HEADERS });
  } catch (e) {
    console.error("[public] catalogue", e);
    return NextResponse.json({ ok: false, error: "server" }, { status: 500, headers: { "Access-Control-Allow-Origin": "*" } });
  }
}

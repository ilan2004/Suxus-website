import { NextResponse } from "next/server";
import { getSetting } from "@/lib/settings";
import { pieceFabrics, soldOutFabrics, tryonFabrics, type TryonFabric } from "@/lib/tryon";

export const dynamic = "force-dynamic";

const HEADERS = {
  // read by the shop website (suxus.shop) from the visitor's browser; public fields only, no cookies
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET",
  // the website's visitors share one cached copy for 5 minutes, so they never load the database
  "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=600",
};

/**
 * Fabrics for the shop website: active, in stock (balance > 0) and with a photo — the same list customers see on the
 * try-on page. Code, name, colour, pattern, Shirting / Suiting, the sale rate and the item description. Never cost, family
 * price, supplier, bill number or remarks.
 */
export async function GET(req: Request) {
  try {
    const origin = new URL(req.url).origin;
    const abs = (u: string | null | undefined) => (!u ? null : /^https?:\/\//.test(u) ? u : origin + u);
    const newSince = new Date(Date.now() + 5.5 * 3600 * 1000 - 13 * 86400000).toISOString().slice(0, 10);
    const pub = (f: TryonFabric) => ({
      code: f.code,
      name: f.name,
      colour: f.colour,
      pattern: f.pattern,
      kind: f.forPant ? "Suiting" : "Shirting",
      rate: f.rate,
      thumb: abs(f.thumb),
      photo: abs(f.photo),
      // all photos (main first), for the website's gallery
      photos: f.photos.map((p) => ({ photo: abs(p.photo), thumb: abs(p.thumb) })),
      addedOn: f.addedOn,
      unit: f.unit,
      pieceMtr: f.pieceMtr,
      available: f.available,
      collection: f.collection,
      description: f.description,
      lea: f.lea,
      composition: f.composition,
      cut: f.cut,
      // real MRP only (supplier's / typed), above today's rate: shown crossed out
      mrp: f.mrp,
      // came in during the last 14 days: "New" on the website, shown first
      isNew: f.addedOn >= newSince,
    });
    const fabrics = (await tryonFabrics()).map(pub).sort((a, b) => Number(b.isNew) - Number(a.isNew) || (a.isNew && b.isNew ? b.addedOn.localeCompare(a.addedOn) : 0));
    // stock run out (still active in the ERP): shown on the website as Sold out — a separate list, so pages that
    // count or order fabrics keep using only "fabrics"
    const soldOut = (await soldOutFabrics()).map(pub);
    // cloth sold in whole pieces (rate per piece): listed on the website, ordered on WhatsApp (not in "fabrics",
    // which the order page and try-on read by the metre)
    const pieces = (await pieceFabrics()).map(pub).sort((a, b) => Number(b.isNew) - Number(a.isNew) || (a.isNew && b.isNew ? b.addedOn.localeCompare(a.addedOn) : 0));
    // website cart: delivery charges (Kerala / outside) and when delivery is free
    const shop = await getSetting("shop");
    const delivery = { kerala: shop.deliveryKerala ?? 60, other: shop.deliveryOther ?? 100, freeKerala: shop.freeKerala ?? 999, freeOther: shop.freeOther ?? 1499 };
    // metres the website starts with for one shirt / one trouser (Settings → Shop & bills)
    const lengths = { shirt: shop.webShirtMtr ?? 1.6, trouser: shop.webTrouserMtr ?? 1.3 };
    return NextResponse.json({ ok: true, fabrics, pieces, soldOut, delivery, lengths, tryon: origin + "/tryon" }, { headers: HEADERS });
  } catch (e) {
    console.error("[public] fabrics", e);
    return NextResponse.json({ ok: false, error: "server" }, { status: 500, headers: { "Access-Control-Allow-Origin": "*" } });
  }
}

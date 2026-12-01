/**
 * Supplier catalogue import (handover data → catalogue_versions / catalogue_items / catalogue_source_pending).
 *
 *   DATABASE_URL=… npx tsx scripts/import-catalogue.ts --preview STAGING_IMPORT_PREVIEW.csv --master SUXUS_FINAL_MASTER_DATABASE.csv \
 *     --recrops RECROP_MANIFEST.json --pending SUXUS_SOURCE_PENDING_SWATCHES.csv --media <folder laid out like the media store> [--dry-run]
 *
 * Safe to run again (keyed on record_id): data fields are refreshed, the review decision is kept — unless the picture
 * itself changed, then an approved swatch goes back to pending. Nothing is published. Every media key is checked
 * against the media folder first: a missing file stops the import (no broken picture links).
 */
import fs from "node:fs";
import path from "node:path";
import postgres from "postgres";
import { mapCatalogue } from "../src/lib/supplier-map";

const arg = (k: string) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const dry = process.argv.includes("--dry-run");
const need = (k: string) => arg(k) ?? (console.error(`--${k} is required`), process.exit(1));

/** RFC 4180 CSV → objects (quoted fields, doubled quotes, newlines in quotes). */
function readCsv(file: string): Record<string, string>[] {
  const s = fs.readFileSync(file, "utf8").replace(/^﻿/, "");
  const rows: string[][] = [];
  let row: string[] = [];
  let f = "";
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"' && s[i + 1] === '"') (f += '"'), i++;
      else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") row.push(f), (f = "");
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(f), rows.push(row), (row = []), (f = "");
    } else f += c;
  }
  if (f || row.length) row.push(f), rows.push(row);
  const [head, ...body] = rows.filter((r) => r.some((x) => x !== ""));
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ""])));
}

/** The importer's source label for each PDF (kept as-is; the real supplier is supplier_id, from the approved mapping). */
function supplierOf(pdf: string) {
  const p = pdf.toUpperCase();
  if (p.includes("DARSHAN VALJI")) return "Darshan Valji";
  if (p.includes("GWALIOR")) return "Gwalior (Shree Uniforms)";
  if (p.includes("FAST TRACK")) return "Fast Track";
  if (p.includes("MINI EXPRESS")) return "Mini Express";
  if (p.includes("MINI HUB")) return "Mini Hub";
  if (p.includes("MUKESH")) return "Mukesh Uniforms";
  if (p.includes("SPARSH")) return "Sparsh Fab";
  return pdf.replace(/\.pdf$/i, "");
}
const slug = (pdf: string) => pdf.replace(/\.pdf$/i, "").replace(/[^A-Za-z0-9]+/g, "_").replace(/^_|_$/g, "");

async function main() {
  const preview = readCsv(need("preview"));
  const master = new Map(readCsv(need("master")).map((r) => [r.record_id, r]));
  const recrops = new Map((JSON.parse(fs.readFileSync(need("recrops"), "utf8")) as { record_id: string; image_key: string; thumb_key: string; sha256: string; width: number; height: number; flags: string[] }[]).map((r) => [r.record_id, r]));
  const pending = readCsv(need("pending"));
  const media = need("media");
  const pages = new Set(fs.readdirSync(path.join(media, "pages")));
  const pageKey = (pdf: string, n: number) => {
    for (const name of [`${slug(pdf)}-p-${n}.jpg`, `${slug(pdf)}-p-${String(n).padStart(2, "0")}.jpg`]) if (pages.has(name)) return `pages/${name}`;
    return null;
  };

  // versions
  const versions = new Map<string, { label: string; pages: number }>();
  for (const r of preview) {
    const label = /\[(.+)\]$/.exec(r.catalogue_version)?.[1] ?? "Original";
    const v = versions.get(r.supplier_pdf) ?? { label, pages: 0 };
    v.pages = Math.max(v.pages, Number(r.source_page));
    versions.set(r.supplier_pdf, v);
  }

  // items, with every media key checked
  const missing: string[] = [];
  const items = preview.map((r) => {
    const m = master.get(r.record_id);
    if (!m) throw new Error(`${r.record_id} is not in the master register`);
    const rc = recrops.get(r.record_id);
    const flags = r.review_flags ? r.review_flags.split(";").filter(Boolean) : [];
    const item = {
      record_id: r.record_id,
      source_pdf: r.supplier_pdf,
      source_page: Number(r.source_page),
      collection_name: r.collection_name || null,
      collection_code: r.collection_code || null,
      printed_identifier: r.printed_identifier || null,
      printed_identifier_raw: r.printed_identifier_raw || null,
      identifier_type: r.identifier_type,
      record_type: r.record_type || null,
      verification_status: r.verification_status || null,
      image_key: rc ? rc.image_key : r.r2_original_key,
      thumb_key: rc ? rc.thumb_key : r.r2_thumb_key,
      image_sha256: rc ? rc.sha256 : r.image_sha256,
      image_width: rc ? rc.width : Number(m.image_width_px) || null,
      image_height: rc ? rc.height : Number(m.image_height_px) || null,
      image_source: rc ? "recrop" : "handover",
      handover_image_key: rc ? r.r2_original_key : null,
      handover_sha256: rc ? r.image_sha256 : null,
      page_key: pageKey(r.supplier_pdf, Number(r.source_page)),
      // a re-cut picture replaces the crop warnings with its own notes
      review_flags: rc ? ["recropped", ...rc.flags, ...flags.filter((f) => !f.startsWith("crop_review"))] : flags,
    };
    for (const k of [item.image_key, item.thumb_key, item.handover_image_key, item.page_key]) if (k && !fs.existsSync(path.join(media, k))) missing.push(`${r.record_id}: ${k}`);
    if (!item.page_key) missing.push(`${r.record_id}: page image for ${r.supplier_pdf} p${r.source_page}`);
    return item;
  });
  for (const pdf of versions.keys()) if (!fs.existsSync(path.join(media, "pdfs", `${slug(pdf)}.pdf`))) missing.push(`PDF ${pdf}`);
  if (recrops.size && [...recrops.keys()].some((id) => !items.find((i) => i.record_id === id))) throw new Error("A re-crop is for a record that is not in the preview");

  const count = (k: keyof (typeof items)[number]) => items.reduce<Record<string, number>>((a, i) => ((a[String(i[k])] = (a[String(i[k])] ?? 0) + 1), a), {});
  console.log(`[catalogue] ${versions.size} catalogue versions, ${items.length} swatches, ${pending.length} labels without a swatch`);
  console.log("[catalogue] by kind:", count("identifier_type"));
  console.log("[catalogue] by picture:", count("image_source"));
  if (missing.length) {
    console.error(`[catalogue] ${missing.length} media file(s) missing — nothing imported:\n  ${missing.slice(0, 20).join("\n  ")}`);
    process.exit(1);
  }
  console.log("[catalogue] every picture, thumbnail, page image and PDF is present in the media folder");
  if (dry) return console.log("[catalogue] dry run — database not touched");

  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const sql = postgres(url, { max: 1, prepare: false });
  try {
    await sql.begin(async (tx) => {
      const ids = new Map<string, number>();
      // supplier masters (migration 0040 + its data fix): a catalogue takes its supplier ID from the Owner-approved mapping; one in no list stays unassigned
      const masters = new Map<string, number>((await tx`select code, id from suppliers where code is not null`).map((r) => [String(r.code), Number(r.id)]));
      for (const [pdf, v] of versions) {
        const m = mapCatalogue(pdf);
        const supplierId = m?.supplier ? (masters.get(m.supplier) ?? null) : null;
        const [row] = await tx`
          insert into catalogue_versions (supplier_name, source_pdf, version_label, pdf_key, page_count, supplier_id, brand_name, catalogue_name, supplier_assignment, supplier_basis)
          values (${supplierOf(pdf)}, ${pdf}, ${v.label}, ${`pdfs/${slug(pdf)}.pdf`}, ${v.pages}, ${supplierId}, ${m?.brand ?? null}, ${m ? (m.catalogue ?? pdf.replace(/\.pdf$/i, "")) : null},
                  ${m ? (supplierId ? "assigned" : m.assignment) : "unassigned"}, ${m?.basis ?? null})
          on conflict (source_pdf) do update set version_label = excluded.version_label, pdf_key = excluded.pdf_key, page_count = greatest(catalogue_versions.page_count, excluded.page_count)
          returning id`;
        ids.set(pdf, row.id);
      }
      let created = 0, updated = 0, reset = 0;
      for (const i of items) {
        const [r] = await tx`
          insert into catalogue_items (record_id, version_id, source_page, collection_name, collection_code, printed_identifier, printed_identifier_raw,
            identifier_type, record_type, verification_status, image_key, thumb_key, image_sha256, image_width, image_height, image_source,
            handover_image_key, handover_sha256, page_key, review_flags)
          values (${i.record_id}, ${ids.get(i.source_pdf)!}, ${i.source_page}, ${i.collection_name}, ${i.collection_code}, ${i.printed_identifier}, ${i.printed_identifier_raw},
            ${i.identifier_type}, ${i.record_type}, ${i.verification_status}, ${i.image_key}, ${i.thumb_key}, ${i.image_sha256}, ${i.image_width}, ${i.image_height}, ${i.image_source},
            ${i.handover_image_key}, ${i.handover_sha256}, ${i.page_key}, ${sql.json(i.review_flags)})
          on conflict (record_id) do update set
            version_id = excluded.version_id, source_page = excluded.source_page, collection_name = excluded.collection_name, collection_code = excluded.collection_code,
            printed_identifier = excluded.printed_identifier, printed_identifier_raw = excluded.printed_identifier_raw, identifier_type = excluded.identifier_type,
            record_type = excluded.record_type, verification_status = excluded.verification_status, image_key = excluded.image_key, thumb_key = excluded.thumb_key,
            image_width = excluded.image_width, image_height = excluded.image_height, image_source = excluded.image_source,
            handover_image_key = excluded.handover_image_key, handover_sha256 = excluded.handover_sha256, page_key = excluded.page_key, review_flags = excluded.review_flags,
            -- a different picture must be checked again
            review_status = case when catalogue_items.image_sha256 is distinct from excluded.image_sha256 and catalogue_items.review_status = 'approved' then 'pending' else catalogue_items.review_status end,
            review_note = case when catalogue_items.image_sha256 is distinct from excluded.image_sha256 and catalogue_items.review_status = 'approved' then 'Picture changed — check again' else catalogue_items.review_note end,
            image_sha256 = excluded.image_sha256,
            updated_at = now()
          returning (xmax = 0) as inserted, review_note = 'Picture changed — check again' and updated_at > now() - interval '5 seconds' as was_reset`;
        if (r.inserted) created++;
        else updated++;
        if (r.was_reset) reset++;
      }
      const [{ n }] = await tx`select count(*)::int as n from catalogue_source_pending`;
      if (n === 0)
        for (const p of pending)
          await tx`insert into catalogue_source_pending (source_pdf, source_page, collection_name, printed_identifier, status, developer_action)
                   values (${p.supplier_pdf}, ${Number(p.source_page) || null}, ${p.collection_name || null}, ${p.printed_identifier || null}, ${p.status}, ${p.developer_action || null})`;
      console.log(`[catalogue] swatches: ${created} new, ${updated} refreshed (review kept), ${reset} back to pending (picture changed); labels without a swatch: ${n === 0 ? pending.length + " added" : n + " already there"}`);
    });
  } finally {
    await sql.end();
  }
}

main().catch((e) => {
  console.error("[catalogue] import failed:", e);
  process.exit(1);
});

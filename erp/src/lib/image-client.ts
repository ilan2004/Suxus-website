/**
 * Browser-side photo processing: phone / gallery / DSLR photos (often 3–20 MB, HEIC) → WebP ≤ 1500 px + 300 px thumbnail.
 * Each photo is analysed for a SUXUS scale card: if found, the customer-facing photo has the card cropped out and the
 * original (with the card) is kept separately for measurement only.
 * Falls back to JPEG where the browser cannot encode WebP (older Safari).
 */
import { detectColour, type ColourSuggestion } from "./colour-detect";
import { analyseFabric, findLargeRepeat, findRepeat, topColours, type FabricAnalysis } from "./fabric-analysis";

const MAX_SIDE = 1500;
const THUMB = 300;
const TARGET_BYTES = 300 * 1024;

let webpOk: boolean | null = null;
function canEncodeWebp() {
  if (webpOk == null) {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    webpOk = c.toDataURL("image/webp").startsWith("data:image/webp");
  }
  return webpOk;
}

const isHeic = (f: File) => /heic|heif/i.test(f.type) || /\.(heic|heif)$/i.test(f.name);

async function decode(file: File): Promise<ImageBitmap | HTMLImageElement> {
  try {
    return await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    /* try other ways below */
  }
  if (isHeic(file)) {
    // Browsers other than Safari cannot read HEIC — convert it first (library loaded only when needed).
    const heic2any = (await import("heic2any")).default;
    const out = await heic2any({ blob: file, toType: "image/jpeg", quality: 0.92 });
    const blob = Array.isArray(out) ? out[0] : out;
    return await createImageBitmap(blob, { imageOrientation: "from-image" });
  }
  return await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("This photo format cannot be read. Please use JPG, PNG, HEIC or WebP."));
    img.src = URL.createObjectURL(file);
  });
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not process the photo"))), type, quality));
}

async function encode(canvas: HTMLCanvasElement, type: string) {
  let out = await toBlob(canvas, type, 0.8);
  for (const q of [0.72, 0.64, 0.56]) {
    if (out.size <= TARGET_BYTES) break;
    out = await toBlob(canvas, type, q);
  }
  return out;
}

export type ProcessedPhoto = {
  /** Customer-facing photo: the scale card cropped out. */
  photo: Blob;
  thumb: Blob;
  /** Original WITH the card (only when a card was found) — measurement only, never shown. */
  original: Blob | null;
  ext: "webp" | "jpg";
  colour: ColourSuggestion | null;
  analysis: FabricAnalysis | null;
};

export async function processPhoto(file: File): Promise<ProcessedPhoto> {
  if (!/^image\//.test(file.type) && !isHeic(file)) throw new Error("Please choose a photo (JPG, PNG, HEIC or WebP).");
  const img = await decode(file);
  const w = img.width;
  const h = img.height;
  const webp = canEncodeWebp();
  const type = webp ? "image/webp" : "image/jpeg";

  // Whole photo at ≤ 1500 px (longest side, aspect kept) — analysed at this size
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const big = document.createElement("canvas");
  big.width = Math.round(w * scale);
  big.height = Math.round(h * scale);
  const bctx = big.getContext("2d", { willReadFrequently: true })!;
  bctx.imageSmoothingQuality = "high";
  bctx.drawImage(img, 0, 0, big.width, big.height);
  if ("close" in img) img.close();

  let analysis: FabricAnalysis | null = null;
  try {
    analysis = analyseFabric(bctx.getImageData(0, 0, big.width, big.height));
  } catch (e) {
    console.warn("fabric analysis failed", e);
  }

  // Customer-facing version: the card cropped out (whole photo when there is no card)
  let shown = big;
  if (analysis?.card) {
    const c = analysis.crop;
    const cut = document.createElement("canvas");
    // same pixels as the ≤ 1500 px photo, never enlarged
    cut.width = c.w;
    cut.height = c.h;
    const cctx = cut.getContext("2d")!;
    cctx.imageSmoothingQuality = "high";
    cctx.drawImage(big, c.x, c.y, c.w, c.h, 0, 0, cut.width, cut.height);
    shown = cut;
  }
  const photo = await encode(shown, type);
  const original = analysis?.card ? await encode(big, type) : null;

  const side = Math.min(shown.width, shown.height);
  const t = document.createElement("canvas");
  t.width = t.height = THUMB;
  const tctx = t.getContext("2d")!;
  tctx.imageSmoothingQuality = "high";
  tctx.drawImage(shown, (shown.width - side) / 2, (shown.height - side) / 2, side, side, 0, 0, THUMB, THUMB);
  const thumb = await toBlob(t, type, 0.75);
  let colour: ColourSuggestion | null = null;
  try {
    colour = detectColour(shown);
  } catch {
    /* suggestion is optional */
  }
  return { photo, thumb, original, ext: webp ? "webp" : "jpg", colour, analysis };
}

/** PUT with upload progress (fetch has no upload progress). */
export function putWithProgress(url: string, blob: Blob, contentType: string, onProgress: (fraction: number) => void) {
  return new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("PUT", url);
    xhr.setRequestHeader("Content-Type", contentType);
    xhr.setRequestHeader("x-upsert", "false");
    xhr.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    xhr.onload = () => (xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Upload failed (${xhr.status})`)));
    xhr.onerror = () => reject(new Error("No connection — check the internet and tap Retry"));
    xhr.ontimeout = () => reject(new Error("Upload timed out — tap Retry"));
    xhr.timeout = 120_000;
    xhr.send(blob);
  });
}

/* ───────────── Flatbed scans: one scan → three photos, pattern size from the scanner's DPI ───────────── */

/** The resolution saved in a scanned JPEG (JFIF header) or PNG (pHYs chunk); null when the file does not say. */
export async function scanDpi(file: File): Promise<number | null> {
  const b = new Uint8Array(await file.slice(0, 256 * 1024).arrayBuffer());
  // JPEG: APP0 "JFIF\0", version (2 bytes), units (1 = dots per inch, 2 = per cm), X density, Y density
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i < b.length - 16; ) {
      if (b[i] !== 0xff) break;
      const marker = b[i + 1];
      const len = (b[i + 2] << 8) | b[i + 3];
      if (marker === 0xe0 && String.fromCharCode(...b.slice(i + 4, i + 8)) === "JFIF") {
        const units = b[i + 11];
        const x = (b[i + 12] << 8) | b[i + 13];
        if (units === 1 && x >= 72) return x;
        if (units === 2 && x >= 28) return Math.round(x * 2.54);
      }
      if (marker === 0xda) break;
      i += 2 + len;
    }
  }
  // PNG: pHYs = pixels per unit X (4), Y (4), unit (1 = metre)
  if (b[0] === 0x89 && b[1] === 0x50) {
    for (let i = 8; i < b.length - 21; ) {
      const len = (b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3];
      const type = String.fromCharCode(...b.slice(i + 4, i + 8));
      if (type === "pHYs") {
        const ppm = ((b[i + 8] << 24) | (b[i + 9] << 16) | (b[i + 10] << 8) | b[i + 11]) >>> 0;
        if (b[i + 16] === 1 && ppm > 2800) return Math.round(ppm * 0.0254);
      }
      if (type === "IDAT") break;
      i += 12 + len;
    }
  }
  return null;
}

export type ScanPart = { label: string; photo: Blob; thumb: Blob };
export type ProcessedScan = { parts: ScanPart[]; ext: "webp" | "jpg"; colour: ColourSuggestion | null; analysis: FabricAnalysis | null };

/**
 * A quick look at a small copy of the middle of the scan: lines across (the repeat runs down the page) and no repeat
 * the other way = horizontal stripes → the whole scan turned 90°, lines down. Checks and plain cloth stay as they are.
 */
function stripesDown(img: ImageBitmap | HTMLImageElement, pxPerMm: number): ImageBitmap | HTMLImageElement | HTMLCanvasElement {
  try {
    const W = img.width, H = img.height;
    const s = Math.min(1, 900 / Math.max(W, H));
    const c = document.createElement("canvas");
    c.width = Math.round(W * s);
    c.height = Math.round(H * s);
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, c.width, c.height);
    const px = ctx.getImageData(0, 0, c.width, c.height);
    const mid = { x: Math.round(c.width * 0.2), y: Math.round(c.height * 0.2), w: Math.round(c.width * 0.6), h: Math.round(c.height * 0.6) };
    const r = findRepeat(px, mid, 1 / (pxPerMm * s));
    if (!r || r.axis !== "down" || r.strength < 0.6) return img;
    const out = document.createElement("canvas");
    out.width = H;
    out.height = W;
    const o = out.getContext("2d")!;
    o.translate(H, 0);
    o.rotate(Math.PI / 2);
    o.drawImage(img, 0, 0);
    return out;
  } catch {
    return img;
  }
}

/**
 * A flatbed scan of the cloth (any size; scanner DPI known): three photos — the whole cloth, a 12 × 16 cm view and a
 * 5 × 5 cm close-up of the weave — all from the middle (edges often have the selvedge, fringe or the lid).
 * The pattern repeat is measured in mm from the DPI, so no scale card is needed.
 */
export async function processScan(file: File, dpi: number): Promise<ProcessedScan> {
  if (!/^image\/(jpeg|png|webp)$/.test(file.type) && !/\.(jpe?g|png|webp)$/i.test(file.name)) throw new Error("Scan must be a JPG or PNG file");
  const decoded = await decode(file);
  const pxPerMm = dpi / 25.4;
  // stripes run down a shirt: a scan with the lines across is turned a quarter, so the photos (and the try-on) show
  // them going down
  const img = stripesDown(decoded, pxPerMm);
  if (img !== decoded && "close" in decoded) decoded.close();
  const W = img.width, H = img.height;
  const webp = canEncodeWebp();
  const type = webp ? "image/webp" : "image/jpeg";
  // the cloth area: 4 % trimmed off each side
  const area = { x: Math.round(W * 0.04), y: Math.round(H * 0.04), w: Math.round(W * 0.92), h: Math.round(H * 0.92) };
  const draw = (r: { x: number; y: number; w: number; h: number }, max = MAX_SIDE) => {
    const s = Math.min(1, max / Math.max(r.w, r.h));
    const c = document.createElement("canvas");
    c.width = Math.round(r.w * s);
    c.height = Math.round(r.h * s);
    const ctx = c.getContext("2d", { willReadFrequently: true })!;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, c.width, c.height);
    return { c, s };
  };
  const centred = (wMm: number, hMm: number) => {
    const w = Math.round(wMm * pxPerMm), h = Math.round(hMm * pxPerMm);
    if (w > area.w * 0.85 || h > area.h * 0.85) return null; // the scan is too small for this view
    return { x: Math.round(area.x + (area.w - w) / 2), y: Math.round(area.y + (area.h - h) / 2), w, h };
  };
  const thumbOf = async (c: HTMLCanvasElement) => {
    const side = Math.min(c.width, c.height);
    const t = document.createElement("canvas");
    t.width = t.height = THUMB;
    const tctx = t.getContext("2d")!;
    tctx.imageSmoothingQuality = "high";
    tctx.drawImage(c, (c.width - side) / 2, (c.height - side) / 2, side, side, 0, 0, THUMB, THUMB);
    return toBlob(t, type, 0.75);
  };

  const main = draw(area);
  // pattern size: measured on the whole cloth, mm per pixel from the DPI
  let analysis: FabricAnalysis | null = null;
  try {
    const px = main.c.getContext("2d")!.getImageData(0, 0, main.c.width, main.c.height);
    const mmPerPx = 1 / (pxPerMm * main.s);
    const whole = { x: 0, y: 0, w: px.width, h: px.height };
    // measured in the middle 60 %: the selvedge's printed name repeats too and would be taken for the pattern
    const mid60 = { x: Math.round(px.width * 0.2), y: Math.round(px.height * 0.2), w: Math.round(px.width * 0.6), h: Math.round(px.height * 0.6) };
    // a check too large to repeat inside that middle part: looked for over nearly the whole scan
    const mid94 = { x: Math.round(px.width * 0.03), y: Math.round(px.height * 0.03), w: Math.round(px.width * 0.94), h: Math.round(px.height * 0.94) };
    analysis = { width: px.width, height: px.height, card: null, mmPerPx: Math.round(mmPerPx * 10000) / 10000, crop: whole, pattern: findRepeat(px, mid60, mmPerPx) ?? findLargeRepeat(px, mid94, mmPerPx), colours: topColours(px, mid60), scanDpi: dpi };
  } catch (e) {
    console.warn("scan analysis failed", e);
  }
  let colour: ColourSuggestion | null = null;
  try {
    colour = detectColour(main.c);
  } catch {
    /* optional */
  }
  const views: { label: string; c: HTMLCanvasElement }[] = [{ label: "Whole cloth", c: main.c }];
  const mid = centred(120, 160);
  if (mid) views.push({ label: "12 × 16 cm", c: draw(mid).c });
  const close = centred(50, 50);
  if (close) views.push({ label: "5 × 5 cm close-up", c: draw(close).c });
  if ("close" in img) img.close();
  const parts: ScanPart[] = [];
  for (const v of views) parts.push({ label: v.label, photo: await encode(v.c, type), thumb: await thumbOf(v.c) });
  return { parts, ext: webp ? "webp" : "jpg", colour, analysis };
}

/**
 * A photo already on the item, turned a quarter clockwise (stripes across → down): the stored photo is read back and
 * saved again as a new photo + thumbnail, so no new scan is needed.
 */
export async function rotatePhoto(url: string): Promise<{ photo: Blob; thumb: Blob; ext: "webp" | "jpg" }> {
  const r = await fetch(url, { cache: "no-store" });
  if (!r.ok) throw new Error("Could not read the photo");
  const img = await createImageBitmap(await r.blob());
  const c = document.createElement("canvas");
  c.width = img.height;
  c.height = img.width;
  const ctx = c.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  ctx.translate(c.width, 0);
  ctx.rotate(Math.PI / 2);
  ctx.drawImage(img, 0, 0);
  img.close();
  const webp = canEncodeWebp();
  const type = webp ? "image/webp" : "image/jpeg";
  const side = Math.min(c.width, c.height);
  const t = document.createElement("canvas");
  t.width = t.height = THUMB;
  const tctx = t.getContext("2d")!;
  tctx.imageSmoothingQuality = "high";
  tctx.drawImage(c, (c.width - side) / 2, (c.height - side) / 2, side, side, 0, 0, THUMB, THUMB);
  return { photo: await encode(c, type), thumb: await toBlob(t, type, 0.75), ext: webp ? "webp" : "jpg" };
}

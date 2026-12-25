/**
 * Free, on-device colour suggestion for fabric photos.
 * Samples the centre of the photo, groups the pixels into a few colour clusters (k-means in CIE-Lab),
 * then names the main cluster (Colour family + a finer shade name, see shade-name.ts) and guesses plain / check / print.
 */
import { shadesOf } from "./shade-name";

type Lab = [number, number, number];

function srgbToLab(r: number, g: number, b: number): Lab {
  const lin = (c: number) => {
    c /= 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  const R = lin(r), G = lin(g), B = lin(b);
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}
const dE = (a: Lab, b: Lab) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

export type ColourSuggestion = {
  family: string; // e.g. "Sea Green", or "Check / Stripe" / "Multicolour / Print" for patterned fabric
  baseFamily: string; // family of the main colour
  shade: string; // e.g. "Light Sky Blue" or "Sky Blue check"
  pattern: "Plain" | "Check / Stripe" | "Multicolour / Print";
  hex: string; // main colour, for the little swatch
};

export function detectColour(img: CanvasImageSource & { width: number; height: number }): ColourSuggestion {
  const S = 72;
  const c = document.createElement("canvas");
  c.width = c.height = S;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  // centre 70 % of the photo — usually the cloth, not the table or hand around it
  const side = Math.min(img.width, img.height) * 0.7;
  ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, S, S);
  const { data } = ctx.getImageData(0, 0, S, S);
  const px: Lab[] = [];
  const rgb: [number, number, number][] = [];
  for (let i = 0; i < data.length; i += 4) {
    px.push(srgbToLab(data[i], data[i + 1], data[i + 2]));
    rgb.push([data[i], data[i + 1], data[i + 2]]);
  }

  // k-means, k = 4, deterministic start (spread across lightness)
  const K = 4;
  const sorted = [...px].sort((a, b) => a[0] - b[0]);
  let cent: Lab[] = Array.from({ length: K }, (_, k) => [...sorted[Math.floor(((k + 0.5) / K) * sorted.length)]] as Lab);
  let assign = new Array(px.length).fill(0);
  for (let it = 0; it < 10; it++) {
    assign = px.map((p) => {
      let best = 0, bd = Infinity;
      cent.forEach((q, k) => {
        const d = dE(p, q);
        if (d < bd) (bd = d), (best = k);
      });
      return best;
    });
    cent = cent.map((q, k) => {
      const mine = px.filter((_, i) => assign[i] === k);
      if (!mine.length) return q;
      return [0, 1, 2].map((j) => mine.reduce((s, p) => s + p[j], 0) / mine.length) as Lab;
    });
  }
  const sizes = cent.map((_, k) => assign.filter((a) => a === k).length / px.length);
  // merge clusters that are visually the same colour (shading / folds)
  const order = cent.map((_, k) => k).sort((a, b) => sizes[b] - sizes[a]);
  const groups: { lab: Lab; share: number; members: number[] }[] = [];
  for (const k of order) {
    const g = groups.find((x) => dE(x.lab, cent[k]) < 18);
    if (g) {
      g.share += sizes[k];
      g.members.push(k);
    } else groups.push({ lab: cent[k], share: sizes[k], members: [k] });
  }
  groups.sort((a, b) => b.share - a.share);
  const main = groups[0];
  const others = groups.slice(1).filter((g) => g.share >= 0.14 && dE(g.lab, main.lab) >= 22);
  const pattern: ColourSuggestion["pattern"] = others.length === 0 ? "Plain" : others.length === 1 ? "Check / Stripe" : "Multicolour / Print";

  const { shade: shadeName, family: baseFamily } = shadesOf(main.lab, 1)[0];

  // average sRGB of the main group, for the swatch
  const idx = rgb.filter((_, i) => main.members.includes(assign[i]));
  const avg = [0, 1, 2].map((j) => Math.round(idx.reduce((s, p) => s + p[j], 0) / Math.max(1, idx.length)));
  const hex = "#" + avg.map((v) => v.toString(16).padStart(2, "0")).join("");

  return {
    family: pattern === "Plain" ? baseFamily : pattern,
    baseFamily,
    shade: pattern === "Plain" ? shadeName : `${shadeName} ${pattern === "Check / Stripe" ? "check" : "print"}`,
    pattern,
    hex,
  };
}

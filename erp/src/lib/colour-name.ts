/** Nearest common colour name for a hex (Lab distance) — used by the try-on prompt and to name a new item from its photo. */
const NAMED: [string, string][] = [
  ["white", "#F7F7F5"],
  ["off-white", "#EDE8DC"],
  ["cream", "#EFE3C8"],
  ["beige", "#D8C3A0"],
  ["khaki", "#B8A47A"],
  ["sand", "#C9B48E"],
  ["light grey", "#C8C8C8"],
  ["grey", "#8E8E8E"],
  ["charcoal grey", "#45474B"],
  ["black", "#1C1C1C"],
  ["sky blue", "#8EC5E8"],
  ["light blue", "#B9D7EE"],
  ["powder blue", "#A9C4DC"],
  ["blue", "#2F5DAA"],
  ["royal blue", "#2849A8"],
  ["navy blue", "#1E2A4A"],
  ["denim blue", "#3E5F8A"],
  ["teal", "#1F6F73"],
  ["turquoise", "#3BB5B0"],
  ["mint green", "#A8DCC0"],
  ["sea green", "#2E8B6E"],
  ["green", "#3E8A44"],
  ["olive green", "#6B6B3A"],
  ["bottle green", "#1F4B35"],
  ["yellow", "#E9CF4A"],
  ["mustard", "#C99A2E"],
  ["orange", "#E07B2E"],
  ["peach", "#F2B99A"],
  ["rust", "#A8502A"],
  ["pink", "#E8A3B8"],
  ["red", "#C0302E"],
  ["maroon", "#781E28"],
  ["wine", "#5E1A2E"],
  ["purple", "#6A3D8F"],
  ["lavender", "#B9A7D8"],
  ["brown", "#6E4A2E"],
  ["coffee brown", "#4A3426"],
  ["tan", "#B07D4F"],
];
function lab(hex: string) {
  const n = parseInt(hex.replace("#", ""), 16);
  const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const x = v / 255;
    return x > 0.04045 ? ((x + 0.055) / 1.055) ** 2.4 : x / 12.92;
  });
  const X = (c[0] * 0.4124 + c[1] * 0.3576 + c[2] * 0.1805) / 0.95047;
  const Y = c[0] * 0.2126 + c[1] * 0.7152 + c[2] * 0.0722;
  const Z = (c[0] * 0.0193 + c[1] * 0.1192 + c[2] * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(Y) - 16, 500 * (f(X) - f(Y)), 200 * (f(Y) - f(Z))];
}
export function colourName(hex: string) {
  const a = lab(hex);
  let best = NAMED[0][0];
  let d = Infinity;
  for (const [name, h] of NAMED) {
    const b = lab(h);
    const e = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
    if (e < d) [d, best] = [e, name];
  }
  return best;
}

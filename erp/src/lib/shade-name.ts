/**
 * Names the colour of a cloth from its photo, the way a person would say it. Used for the Shade / Colour family
 * suggestion on the fabric form. No AI, no cost.
 *
 * Shop photos are lighter or darker than the cloth far more often than they have the wrong hue, so the hue decides
 * first and the lightness counts less: a dark brown is a brown, not a charcoal; a very dark maroon is not a black.
 * Every shade has samples of how cloth really photographs (dull, dark, washed-out), not only the pure colour.
 */
type Lab = [number, number, number];

export function hexToLab(hex: string): Lab {
  const n = parseInt(hex.replace("#", ""), 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
    const x = v / 255;
    return x > 0.04045 ? ((x + 0.055) / 1.055) ** 2.4 : x / 12.92;
  });
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const X = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047), Y = f(r * 0.2126 + g * 0.7152 + b * 0.0722), Z = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
  return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
}

/** name, Malayalam, Colour family (Settings → Dropdown lists), samples — the first sample is the one shown */
const SHADES: [string, string, string, string[]][] = [
  ["White", "വെള്ള", "White", ["#F8F8F6", "#E8E8EA", "#DDDEE2"]],
  ["Off White", "ഓഫ് വൈറ്റ്", "Off-White / Cream", ["#F1EEE4", "#E4DFD6", "#D8D1C8"]],
  ["Cream", "ക്രീം", "Off-White / Cream", ["#EFE5CC", "#EEE9C2", "#E3D8BC"]],
  ["Beige", "ബീജ്", "Beige", ["#D8C3A0", "#CDB79A", "#C8B7A0", "#DCBA8F"]],
  ["Sand", "മണൽ നിറം", "Beige", ["#C9B48A", "#B9A581"]],
  ["Khaki", "കാക്കി", "Beige", ["#B5A06E", "#9A8760", "#A08C68"]],
  ["Dark Khaki", "കടും കാക്കി", "Brown", ["#6F5E40", "#7F6D4C", "#5F5238"]],
  ["Light Grey", "ഇളം ഗ്രേ", "Grey", ["#C4C4C4", "#B4B7B8", "#BDC1BD", "#CDCED0"]],
  ["Ash Grey", "ചാര നിറം", "Grey", ["#9FA0A0", "#ABA8A2", "#A4A8AB"]],
  ["Grey", "ഗ്രേ", "Grey", ["#7D7D7D", "#8B8A86", "#6B6C6E", "#5E5C5B"]],
  ["Blue Grey", "നീല കലർന്ന ഗ്രേ", "Grey", ["#7A8896", "#5E6C7A", "#93A0AD", "#4A5661"]],
  ["Charcoal", "കടും ഗ്രേ", "Grey", ["#3E3F42", "#4B4B4D", "#36383A"]],
  ["Black", "കറുപ്പ്", "Black", ["#151515", "#212123", "#262628", "#2B2B2C"]],
  ["Grey Brown", "ഗ്രേ കലർന്ന ബ്രൗൺ", "Brown", ["#8B7B6E", "#998A7C", "#857A6C"]],
  ["Brown", "ബ്രൗൺ", "Brown", ["#6B4A2E", "#7A5A44", "#8B6B55", "#91675B", "#6B5A4F", "#66594F"]],
  ["Light Brown", "ഇളം ബ്രൗൺ", "Brown", ["#A98463", "#B08F74", "#9C7A5E"]],
  ["Coffee", "കാപ്പി നിറം", "Brown", ["#4E3626", "#40302A", "#362A24", "#54433A"]],
  ["Navy Blue", "നേവി ബ്ലൂ", "Navy Blue", ["#1F2A44", "#1E222C", "#262E3F", "#2C3850", "#161D33"]],
  ["Royal Blue", "റോയൽ ബ്ലൂ", "Blue", ["#2D4FB8", "#24408F"]],
  ["Blue", "നീല", "Blue", ["#3366CC", "#4A6FA8", "#5B7FB5"]],
  ["Denim Blue", "ഡെനിം നീല", "Blue", ["#3E5F8A", "#46607F", "#34506F"]],
  ["Sky Blue", "ആകാശനീല", "Sky Blue", ["#9CC9EA", "#8DB4D6", "#7FAFD8"]],
  ["Light Sky Blue", "ഇളം ആകാശനീല", "Sky Blue", ["#C3E0F5", "#C9DCEB"]],
  ["Powder Blue", "പൗഡർ ബ്ലൂ", "Sky Blue", ["#B6CCE0", "#A9BBD0", "#AAB4C6", "#95B2CB", "#95A9BB"]],
  ["Aqua Blue", "അക്വാ ബ്ലൂ", "Sky Blue", ["#9BD6E1", "#7CC4D0"]],
  ["Teal", "നീലപ്പച്ച", "Sea Green", ["#1F7A7A", "#16445A", "#2A5F66", "#23484E", "#4F99A6"]],
  ["Sea Green", "കടൽപ്പച്ച", "Sea Green", ["#3BA37A", "#5FA898", "#94C1BC", "#6FA59B"]],
  ["Mint Green", "മിന്റ് പച്ച", "Sea Green", ["#A8DCC0", "#B3D5CE", "#C6DDD0"]],
  ["Pista Green", "പിസ്ത പച്ച", "Green", ["#B5C99A", "#A3B184", "#C3D5B8", "#949A6E"]],
  ["Light Green", "ഇളം പച്ച", "Green", ["#9CCB86", "#86B377"]],
  ["Green", "പച്ച", "Green", ["#2E7D46", "#4A7A4A", "#5C8A5C"]],
  ["Bottle Green", "കടും പച്ച", "Green", ["#1B4D33", "#22392E", "#2B463A", "#39423B"]],
  ["Olive Green", "ഒലിവ് പച്ച", "Green", ["#6B7A34", "#6A7050", "#5A5E3C", "#454933"]],
  ["Lemon Yellow", "ഇളം മഞ്ഞ", "Yellow", ["#F3E36A", "#F7EEB5", "#F1E695"]],
  ["Yellow", "മഞ്ഞ", "Yellow", ["#F2D24B", "#E8C437"]],
  ["Mustard", "കടുക് മഞ്ഞ", "Yellow", ["#C99A2E", "#B98B2F", "#A97F2C"]],
  ["Orange", "ഓറഞ്ച്", "Orange", ["#E8812E", "#D9742C"]],
  ["Peach", "പീച്ച്", "Orange", ["#F2B99A", "#F4B3A3", "#EBC4AE"]],
  ["Rust", "തുരുമ്പ് നിറം", "Orange", ["#A9532E", "#94492B", "#B5653F"]],
  ["Light Red", "ഇളം ചുവപ്പ്", "Red", ["#D9776F", "#BE8078", "#CC6E68"]],
  ["Red", "ചുവപ്പ്", "Red", ["#C62E2E", "#A82A2E"]],
  ["Maroon", "മറൂൺ", "Maroon", ["#6E1F2A", "#5A2A30", "#4A262C", "#382428", "#7C3A40"]],
  ["Wine", "വൈൻ", "Maroon", ["#5A1F35", "#6A3B4F", "#4B2A3B", "#6A3B5F"]],
  ["Pink", "പിങ്ക്", "Pink", ["#E888A8", "#D89CBC", "#D6809C"]],
  ["Baby Pink", "ഇളം പിങ്ക്", "Pink", ["#F5C6D3", "#F0CAC3", "#E9CBD0", "#DAABC4"]],
  ["Dusty Pink", "മങ്ങിയ പിങ്ക്", "Pink", ["#B98A92", "#A87C84", "#C49DA2"]],
  ["Lavender", "ലാവെൻഡർ", "Purple", ["#B9A3D6", "#BDB1D1", "#B58AB0", "#C9BEDA"]],
  ["Purple", "പർപ്പിൾ", "Purple", ["#6A3D8F", "#5A4274", "#7D5F96", "#46345A"]],
  ["Grape", "മുന്തിരി നിറം", "Purple", ["#675662", "#5B4655", "#7A6674"]],
];
const REFS = SHADES.flatMap(([name, ml, family, hexes]) => hexes.map((h) => ({ name, ml, family, hex: hexes[0], lab: hexToLab(h) })));

/** hue counts most, then colourfulness, then lightness */
function apart(a: Lab, b: Lab) {
  const Ca = Math.hypot(a[1], a[2]), Cb = Math.hypot(b[1], b[2]);
  const dC = Ca - Cb;
  const dH2 = Math.max(0, (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2 - dC * dC);
  return Math.sqrt((0.55 * (a[0] - b[0])) ** 2 + dC * dC + 2.2 * dH2);
}

export type ShadeGuess = { shade: string; ml: string; family: string; hex: string };

/** The likely shades, best first (each shade once). */
export function shadesOf(lab: Lab, max = 4): ShadeGuess[] {
  const best = new Map<string, { d: number; g: ShadeGuess }>();
  for (const r of REFS) {
    const d = apart(lab, r.lab);
    const was = best.get(r.name);
    if (!was || d < was.d) best.set(r.name, { d, g: { shade: r.name, ml: r.ml, family: r.family, hex: r.hex } });
  }
  return [...best.values()].sort((a, b) => a.d - b.d).slice(0, max).map((x) => x.g);
}
export const shadesOfHex = (hex: string, max = 4) => (/^#[0-9a-f]{6}$/i.test(hex) ? shadesOf(hexToLab(hex), max) : []);

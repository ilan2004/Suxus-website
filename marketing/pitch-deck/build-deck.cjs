// Builds SUXUS-Shop-Plan.pptx, the pitch of the shop and brand plan.
// Images come from ../images/<ID>.png (IDs in ../IMAGE-BRIEF.md). Until an image exists,
// its slot shows a labelled placeholder. Add images, then run: npm install && npm run build

const fs = require("fs");
const path = require("path");
const pptxgen = require("pptxgenjs");

const IMG_DIR = path.join(__dirname, "..", "images");
const OUT = path.join(__dirname, "SUXUS-Shop-Plan.pptx");

const GREEN = "153D33";
const GREEN_2 = "1E4D41";
const GOLD = "C8A96A";
const GOLD_DARK = "8A6F36";
const CREAM = "F7F2E8";
const PAPER = "FBFBF8";
const MUTED = "4D6A61";
const SOFT_ON_DARK = "CFDCD5";
const FONT = "Arial";

const pres = new pptxgen();
pres.layout = "LAYOUT_WIDE"; // 13.333 x 7.5 in
pres.title = "SUXUS: The Shop Plan";
pres.author = "SUXUS";

const W = 13.333;
const M = 0.6; // margin

pres.defineSlideMaster({
  title: "DARK",
  background: { color: GREEN },
  slideNumber: { x: W - 1.0, y: 6.95, w: 0.5, h: 0.3, fontFace: FONT, fontSize: 10, color: SOFT_ON_DARK, align: "right" },
});
pres.defineSlideMaster({
  title: "LIGHT",
  background: { color: PAPER },
  slideNumber: { x: W - 1.0, y: 6.95, w: 0.5, h: 0.3, fontFace: FONT, fontSize: 10, color: MUTED, align: "right" },
});

function findImage(id) {
  for (const ext of ["png", "jpg", "jpeg", "webp"]) {
    const p = path.join(IMG_DIR, `${id}.${ext}`);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

// Pixel size of a PNG (from its IHDR header). pptxgenjs's "cover" sizing needs the image's
// real proportions to work out the crop; without them it stretches the image to the slot.
function pngSize(p) {
  const b = fs.readFileSync(p);
  if (b.length > 24 && b.toString("ascii", 12, 16) === "IHDR") {
    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  }
  return null;
}

const missing = [];
// fit "cover" crops the image to fill the slot; "contain" shows the whole image, centred in the slot.
function image(slide, id, label, x, y, w, h, dark = false, fit = "cover") {
  const p = findImage(id);
  if (p) {
    const px = pngSize(p);
    if (fit === "contain" && px) {
      const s = Math.min(w / px.w, h / px.h);
      const cw = px.w * s, ch = px.h * s;
      slide.addImage({ path: p, x: x + (w - cw) / 2, y: y + (h - ch) / 2, w: cw, h: ch, altText: label });
      return;
    }
    const ih = px ? (w * px.h) / px.w : h; // image height at slot width, keeping its proportions
    slide.addImage({ path: p, x, y, w, h: ih, sizing: { type: "cover", w, h }, altText: label });
    return;
  }
  missing.push(id);
  slide.addShape(pres.shapes.RECTANGLE, {
    x, y, w, h,
    fill: { color: dark ? GREEN_2 : CREAM },
    line: { color: GOLD, width: 1.25, dashType: "dash" },
  });
  slide.addText(
    [
      { text: `Image ${id}`, options: { bold: true, fontSize: 16, color: dark ? GOLD : GOLD_DARK, breakLine: true } },
      { text: label, options: { fontSize: 12, color: dark ? SOFT_ON_DARK : MUTED, breakLine: true } },
      { text: "See IMAGE-BRIEF.md", options: { fontSize: 10, color: dark ? SOFT_ON_DARK : MUTED, italic: true } },
    ],
    { x: x + 0.2, y, w: w - 0.4, h, align: "center", valign: "middle", fontFace: FONT, isTextBox: true }
  );
}

function eyebrow(slide, text, dark) {
  slide.addText(text.toUpperCase(), {
    x: M, y: 0.45, w: 8, h: 0.35, fontFace: FONT, fontSize: 12, bold: true, charSpacing: 3,
    color: dark ? GOLD : GOLD_DARK, margin: 0, isTextBox: true,
  });
}
function title(slide, text, dark, w = W - 2 * M) {
  slide.addText(text, {
    x: M, y: 0.85, w, h: 1.0, fontFace: FONT, fontSize: 36, bold: true,
    color: dark ? CREAM : GREEN, margin: 0, valign: "top", isTextBox: true,
  });
}
function body(slide, text, x, y, w, h, opts = {}) {
  slide.addText(text, {
    x, y, w, h, fontFace: FONT, fontSize: 16, color: opts.dark ? SOFT_ON_DARK : MUTED,
    margin: 0, valign: "top", paraSpaceAfter: 6, isTextBox: true, ...opts.extra,
  });
}
function bullets(items, dark) {
  return items.map((t, i) => ({
    text: t,
    options: { bullet: true, breakLine: i < items.length - 1, color: dark ? SOFT_ON_DARK : MUTED },
  }));
}
function card(slide, x, y, w, h, head, text, dark = false) {
  slide.addShape(pres.shapes.ROUNDED_RECTANGLE, {
    x, y, w, h, rectRadius: 0.08, fill: { color: dark ? GREEN_2 : CREAM }, line: { type: "none" },
  });
  slide.addText(
    [
      { text: head, options: { bold: true, fontSize: 17, color: dark ? GOLD : GREEN, breakLine: true } },
      { text, options: { fontSize: 14, color: dark ? SOFT_ON_DARK : MUTED } },
    ],
    { x: x + 0.25, y: y + 0.2, w: w - 0.5, h: h - 0.4, fontFace: FONT, valign: "top", margin: 0, paraSpaceAfter: 6, isTextBox: true }
  );
}

// ---------- 1. Cover ----------
{
  const s = pres.addSlide({ masterName: "DARK" });
  image(s, "D01", "Shop interior at golden hour", 6.9, 0, W - 6.9, 7.5, true);
  s.addText("SUXUS", { x: M, y: 1.6, w: 6, h: 1.1, fontFace: FONT, fontSize: 66, bold: true, color: CREAM, charSpacing: 4, margin: 0, isTextBox: true });
  s.addText("Heritage Tailor", { x: M, y: 2.7, w: 6, h: 0.5, fontFace: FONT, fontSize: 22, color: GOLD, margin: 0, isTextBox: true });
  s.addText("The plan for our shop, our brand and our first year", {
    x: M, y: 3.7, w: 5.8, h: 1.0, fontFace: FONT, fontSize: 24, color: CREAM, margin: 0, valign: "top", isTextBox: true,
  });
  s.addText("Pallikkal, Malappuram  ·  Opening January 2027", { x: M, y: 6.6, w: 6, h: 0.4, fontFace: FONT, fontSize: 13, color: SOFT_ON_DARK, margin: 0, isTextBox: true });
  s.addNotes("This is the plan for how SUXUS will look, work and grow. It builds on what we already have: your experience, our website and the AI try-on.");
}

// ---------- 2. The idea ----------
{
  const s = pres.addSlide({ masterName: "LIGHT" });
  eyebrow(s, "The idea", false);
  s.addText("We don’t just stitch.\nWe measure, explain and advise.", {
    x: M, y: 1.6, w: 11.5, h: 2.4, fontFace: FONT, fontSize: 48, bold: true, color: GREEN, margin: 0, valign: "top", isTextBox: true,
  });
  body(s, "SUXUS becomes the tailor who explains. Every recommendation comes with a reason the customer can see: why this cut, why this fabric, why this colour. That trust brings people back and makes them tell others.", M, 4.6, 8.2, 1.6, { extra: { fontSize: 20 } });
  s.addNotes("The one sentence that describes the whole plan. Calm, expert and honest, like a good doctor, with the warmth of a family tailor.");
}

// ---------- 3. Strengths ----------
{
  const s = pres.addSlide({ masterName: "LIGHT" });
  eyebrow(s, "Built on what we have", false);
  title(s, "Four things other shops in town can’t match", false);
  image(s, "D02", "The tailor’s hands with tape and chalk", M, 2.1, 4.2, 4.4);
  const x0 = M + 4.6, cw = 3.55, ch = 2.05, g = 0.3;
  card(s, x0, 2.1, cw, ch, "Your years of craft", "Real fitting experience. This is the heart of the brand.");
  card(s, x0 + cw + g, 2.1, cw, ch, "Saved measurements", "Measured once, and every repeat order is one WhatsApp message.");
  card(s, x0, 2.1 + ch + g, cw, ch, "Website + live stock", "suxus.shop shows our fabrics and takes orders online.");
  card(s, x0 + cw + g, 2.1 + ch + g, cw, ch, "AI try-on", "Customers see a fabric on their own photo before it’s stitched.");
  s.addNotes("We grow from these four strengths. We don’t copy big-city fashion houses.");
}

// ---------- 4. What we will and won't do ----------
{
  const s = pres.addSlide({ masterName: "LIGHT" });
  eyebrow(s, "Staying realistic", false);
  title(s, "We build on our strengths, not on show", false);
  const rows = [
    ["We will", "We won’t"],
    ["Give clear advice with a reason behind it", "Claim things are “scientifically proven”"],
    ["Use simple boards, swatches and good lights", "Buy expensive scanners or gadgets"],
    ["Keep fair local prices", "Pretend to be a luxury boutique"],
    ["Say honestly what suits a customer", "Make trendy designs we can’t make well"],
    ["Do a few things very well", "Offer everything at once"],
  ];
  s.addTable(
    rows.map((r, i) => r.map((c) => ({
      text: c,
      options: i === 0
        ? { bold: true, color: CREAM, fill: { color: GREEN }, fontSize: 16 }
        : { color: GREEN, fill: { color: i % 2 ? CREAM : PAPER }, fontSize: 15 },
    }))),
    { x: M, y: 2.1, w: W - 2 * M, colW: [(W - 2 * M) / 2, (W - 2 * M) / 2], fontFace: FONT, rowH: 0.62, margin: [0.08, 0.2, 0.08, 0.2], border: { type: "none" } }
  );
  s.addNotes("Everything in this plan is something we can actually keep doing when the shop is busy.");
}

// ---------- 5. Floor plan ----------
{
  const s = pres.addSlide({ masterName: "DARK" });
  eyebrow(s, "The shop", true);
  title(s, "Nine zones in one shop", true, 5.6);
  image(s, "Z11", "Floor plan with nine numbered zones", 6.5, 0.6, 6.2, 6.3, true);
  const zones = ["Entrance: how SUXUS works", "Fabric wall, grouped by use", "Fabric test bench", "Colour corner", "Fit wall", "Measuring corner", "Try-on spot", "Uniform and kids corner", "Heritage wall"];
  s.addText(
    zones.map((z, i) => ({ text: `${i + 1}   ${z}`, options: { breakLine: i < zones.length - 1 } })),
    { x: M, y: 2.2, w: 5.6, h: 4.5, fontFace: FONT, fontSize: 17, color: SOFT_ON_DARK, margin: 0, valign: "top", paraSpaceAfter: 8, isTextBox: true }
  );
  s.addNotes("The zones fit a small shop. The exact placement depends on our walls, door and counter.");
}

// ---------- Zone slides (image + points) ----------
function zoneSlide({ eyebrowText, titleText, imgs, points, notes, dark = false }) {
  const s = pres.addSlide({ masterName: dark ? "DARK" : "LIGHT" });
  eyebrow(s, eyebrowText, dark);
  title(s, titleText, dark);
  const textW = 4.6;
  s.addText(bullets(points, dark), {
    x: M, y: 2.15, w: textW, h: 4.6, fontFace: FONT, fontSize: 16, margin: 0, valign: "top", paraSpaceAfter: 10, isTextBox: true,
  });
  const ix = M + textW + 0.4, iw = W - ix - M, iy = 2.15, ih = 4.6;
  if (imgs.length === 1) {
    image(s, imgs[0][0], imgs[0][1], ix, iy, iw, ih, dark);
  } else {
    const g = 0.25, each = (iw - g * (imgs.length - 1)) / imgs.length;
    imgs.forEach(([id, label], i) => image(s, id, label, ix + i * (each + g), iy, each, ih, dark));
  }
  s.addNotes(notes);
}

zoneSlide({
  eyebrowText: "Zones 1–2",
  titleText: "Choosing fabric becomes easy",
  imgs: [["Z02", "Fabric wall grouped by use"], ["Z03", "Fabric card on a bolt"]],
  points: [
    "Entrance board: Choose fabric → Get measured → See it on you → Stitched for you",
    "Fabrics grouped by use: Office, Festive, Daily, Uniform, Wedding",
    "Each fabric gets a small card: material, feel, breathability, crease resistance, best use, care",
    "Cards print straight from our stock system",
  ],
  notes: "Customers stop guessing. The card answers the questions they would otherwise ask you one by one.",
});

zoneSlide({
  eyebrowText: "Zone 3",
  titleText: "Customers test the fabric themselves",
  imgs: [["Z04", "Fabric test bench"]],
  points: [
    "Crease: crush for 10 seconds",
    "Breathe: blow through it",
    "Stretch: pull and release",
    "Light: hold it to the light",
    "Water: one drop shows how it takes sweat",
    "Costs almost nothing, and people remember it",
  ],
  notes: "This is the ‘researched’ feel in its simplest form. It also makes good short videos.",
  dark: true,
});

zoneSlide({
  eyebrowText: "Zone 4",
  titleText: "Colours that suit the customer",
  imgs: [["Z05", "Colour corner with mirror and charts"]],
  points: [
    "Daylight-white lights (5000–6500K, CRI 90+) show true colour",
    "No more “it looked different in the shop”",
    "Undertone test: warm or cool, and which colours suit each",
    "Pairings chart: shirt and pant colours that always work",
    "A mirror with fabric to hold under the face",
  ],
  notes: "The lighting is the most scientific thing we can do, and it is cheap. Wrong colour is a common complaint; good lighting prevents it.",
});

zoneSlide({
  eyebrowText: "Zones 5–6",
  titleText: "Fit explained on the wall",
  imgs: [["Z06", "Fit wall with chalk diagrams"], ["Z07", "Measuring corner"]],
  points: [
    "A pant’s nine measurements, and why rise decides comfort",
    "Two numbers, knee and bottom, decide the style",
    "Which cut suits which body",
    "Measuring corner: “Measured once. Saved forever.”",
  ],
  notes: "These are the same lessons as our videos, so the shop and Instagram tell one story.",
  dark: true,
});

zoneSlide({
  eyebrowText: "Zones 7–9",
  titleText: "See it, trust it, remember it",
  imgs: [["Z08", "Try-on spot"], ["Z09", "Uniform corner"], ["Z10", "Heritage wall"]],
  points: [
    "Try-on: three-way mirror and the AI try-on screen",
    "Uniform corner: growth chart and “room to grow” seam allowance",
    "Heritage wall: your story, old tools and photos",
  ],
  notes: "The heritage wall balances the science with warmth. People buy from people.",
});

// ---------- Fit Card ----------
{
  const s = pres.addSlide({ masterName: "LIGHT" });
  eyebrow(s, "The service", false);
  title(s, "Every customer leaves with a Fit Card", false);
  const steps = [
    ["1  Ask three questions", "What’s the occasion? What do you dislike in your clothes now? What matters most: comfort, looks or durability?"],
    ["2  Measure and save", "Measurements are saved under the customer’s name and phone."],
    ["3  Hand over the card", "Their cut, their colours, their fabrics, and our WhatsApp QR code."],
  ];
  steps.forEach(([h, t], i) => card(s, M, 2.1 + i * 1.5, 6.6, 1.3, h, t));
  image(s, "S01", "Printed SUXUS Fit Card", 7.8, 2.1, W - 7.8 - M, 4.3);
  s.addNotes("The card feels like an expert visit. Customers keep it, show it to others, and come back.");
}

// ---------- Looking good ----------
{
  const s = pres.addSlide({ masterName: "DARK" });
  eyebrow(s, "Why tailoring matters", true);
  title(s, "What people notice is what a tailor controls", true);
  const rows = [
    ["What people notice", "What we control"],
    ["Fit", "Everything: cut to the body"],
    ["Shoulders and waist", "Shoulder seam, waist shaping"],
    ["Leg length", "Rise, hem, colour matching"],
    ["Posture", "Collar and armhole that sit right"],
    ["Neatness", "Pressing, finishing, fabric that holds shape"],
    ["Colour", "Advice by undertone, AI try-on"],
  ];
  s.addTable(
    rows.map((r, i) => r.map((c) => ({
      text: c,
      options: i === 0 ? { bold: true, color: GREEN, fill: { color: GOLD }, fontSize: 15 } : { color: CREAM, fill: { color: i % 2 ? GREEN_2 : GREEN }, fontSize: 14 },
    }))),
    { x: M, y: 2.1, w: 6.4, colW: [2.6, 3.8], fontFace: FONT, rowH: 0.55, margin: [0.06, 0.15, 0.06, 0.15], border: { type: "none" } }
  );
  image(s, "C03", "Same man, two fits", 7.3, 2.1, W - 7.3 - M, 4.4, true);
  s.addNotes("Message for customers: you don’t need a new body, you need clothes cut for the one you have.");
}

// ---------- Content ----------
{
  const s = pres.addSlide({ masterName: "LIGHT" });
  eyebrow(s, "Content", false);
  title(s, "One teaching series and ten kinds of post", false);
  image(s, "C01", "Carousel cover: 9 measurements", M, 2.1, 3.4, 4.3);
  image(s, "C02", "Five pants, two numbers", M + 3.65, 2.1, 5.0, 4.3);
  s.addText(
    bullets(["The Tailor’s Tape: fit explained", "Founder story", "Behind the craft", "Fabric of the week", "AI try-on demos", "Before and after", "Customer stories", "Eid, school, Onam, weddings", "Ask the Tailor"], false),
    { x: M + 8.95, y: 2.1, w: W - (M + 8.95) - M, h: 4.4, fontFace: FONT, fontSize: 15, margin: 0, valign: "top", paraSpaceAfter: 6, isTextBox: true }
  );
  s.addNotes("You are the face of the brand. Hands, tape and chalk in every video. Malayalam first, English subtitles.");
}

// ---------- Systems ----------
{
  const s = pres.addSlide({ masterName: "DARK" });
  eyebrow(s, "Systems", true);
  title(s, "Simple systems that bring customers back", true);
  const items = [
    ["Google reviews", "Ask every customer at delivery. 50+ reviews puts us first for “tailor near me”."],
    ["WhatsApp Business", "Catalogue, quick replies, order labels, broadcast lists."],
    ["Saved measurements", "Repeat orders in one message."],
    ["Order updates", "Received → Cutting → Stitching → Ready, with a date promised at booking."],
    ["Fit promise", "Free alterations for a set number of days."],
    ["Referral card", "Bring a friend, both save on stitching."],
  ];
  const cw = (W - 2 * M - 0.6) / 3, ch = 2.05;
  items.forEach(([h, t], i) => card(s, M + (i % 3) * (cw + 0.3), 2.1 + Math.floor(i / 3) * (ch + 0.3), cw, ch, h, t, true));
  s.addNotes("These cost almost nothing. They decide whether a first customer becomes a regular.");
}

// ---------- Timeline ----------
{
  const s = pres.addSlide({ masterName: "LIGHT" });
  eyebrow(s, "Timeline", false);
  title(s, "Eid comes about six weeks after we open", false);
  const marks = [
    ["Dec", "Profiles, Google listing, founder video"],
    ["Jan", "Opening, inauguration, first reviews"],
    ["Feb–Mar", "Ramadan; Eid al-Fitr around 9–10 Mar"],
    ["Apr–May", "Uniform pre-booking, school visits"],
    ["Jun", "Schools reopen"],
    ["Aug–Sep", "Onam"],
    ["Oct–Dec", "Wedding season"],
  ];
  const y = 3.35, x0 = M + 0.85, x1 = W - M - 0.85, step = (x1 - x0) / (marks.length - 1);
  s.addShape(pres.shapes.LINE, { x: x0, y, w: x1 - x0, h: 0, line: { color: GREEN, width: 2 } });
  marks.forEach(([m, t], i) => {
    const cx = x0 + i * step;
    const hot = m === "Feb–Mar";
    s.addShape(pres.shapes.OVAL, { x: cx - 0.13, y: y - 0.13, w: 0.26, h: 0.26, fill: { color: hot ? GOLD : GREEN }, line: { type: "none" } });
    s.addText(m, { x: cx - 0.85, y: y - 0.75, w: 1.7, h: 0.4, align: "center", fontFace: FONT, fontSize: 16, bold: true, color: hot ? GOLD_DARK : GREEN, margin: 0, isTextBox: true });
    s.addText(t, { x: cx - 0.85, y: y + 0.3, w: 1.7, h: 1.4, align: "center", valign: "top", fontFace: FONT, fontSize: 13, color: MUTED, margin: 0, isTextBox: true });
  });
  body(s, "Eid is the busiest stitching season in Malappuram. We open Eid bookings in the week before opening and set a booking cut-off date, so we never take more than we can finish on time.", M, 5.4, W - 2 * M, 1.2, { extra: { fontSize: 17, color: GREEN } });
  s.addNotes("Festival dates depend on the moon; these are approximate. The booking cut-off protects you from overload.");
}

// ---------- First steps ----------
{
  const s = pres.addSlide({ masterName: "DARK" });
  eyebrow(s, "First steps", true);
  title(s, "What we need before opening, and what can wait", true);
  card(s, M, 2.1, 5.9, 4.4, "Before opening", "Daylight lighting (CRI 90+)\nFabric wall grouped by use, with cards\nEntrance board\n2–3 fit wall boards\nMeasuring corner and saved measurements\nTry-on screen", true);
  card(s, M + 6.2, 2.1, 5.9, 4.4, "After opening", "Fabric test bench\nFull colour corner and drape mirror\nUniform growth chart (before June)\nHeritage wall\nPrinted Fit Cards\nNew boards each season", true);
  s.addNotes("Most of this is printed boards, swatch cards and bulbs. No large spending.");
}

// ---------- Decisions ----------
{
  const s = pres.addSlide({ masterName: "LIGHT" });
  eyebrow(s, "Your call", false);
  title(s, "What we need from you", false);
  const asks = [
    ["Your story", "How many years you have worked, and where you started."],
    ["Old photos and tools", "For the heritage wall and the first video."],
    ["Delivery time", "How many days we promise at booking."],
    ["Fit promise", "How many days of free alterations."],
    ["Eid cut-off date", "The last day we take Eid orders."],
    ["Your face on camera", "Short videos of your hands and your advice."],
  ];
  const cw = (W - 2 * M - 0.6) / 3, ch = 2.05;
  asks.forEach(([h, t], i) => card(s, M + (i % 3) * (cw + 0.3), 2.1 + Math.floor(i / 3) * (ch + 0.3), cw, ch, h, t));
  s.addNotes("Six decisions. With these, we can finish the shop boards and start posting.");
}

// ---------- Close ----------
{
  const s = pres.addSlide({ masterName: "DARK" });
  image(s, "P01", "SUXUS signboard at night", 0, 0, 6.2, 7.5, true);
  s.addText("Measured for you,\nnot for an average.", { x: 6.8, y: 2.3, w: 6, h: 1.8, fontFace: FONT, fontSize: 36, bold: true, color: CREAM, margin: 0, valign: "top", isTextBox: true });
  s.addText("SUXUS  ·  Heritage Tailor", { x: 6.8, y: 4.5, w: 6, h: 0.5, fontFace: FONT, fontSize: 18, color: GOLD, margin: 0, isTextBox: true });
  s.addNotes("Close on the promise. Then go through the decisions together.");
}

// ---------- Appendix: brand items and wall boards ----------
{
  const s = pres.addSlide({ masterName: "LIGHT" });
  eyebrow(s, "Appendix", false);
  title(s, "Brand items", false);
  const ids = [["P02", "Carry bag, tag and shirt"], ["P03", "Referral card"], ["C04", "Instagram grid"]];
  const gw = (W - 2 * M - 0.5) / 3;
  ids.forEach(([id, l], i) => image(s, id, l, M + i * (gw + 0.25), 2.1, gw, 4.4));
}
{
  const boards = [
    ["B01", "How SUXUS works"], ["B02", "Anatomy of a pant"], ["B03", "Two numbers, five styles"], ["B04", "Pant break"],
    ["B05", "Undertone test"], ["B06", "Colour wheel rules"], ["B07", "Pairings that always work"], ["B08", "Lighting sign"],
    ["B09", "Seam allowance"], ["B10", "Uniform growth chart"], ["B11", "Measured once"], ["B12", "Test it yourself"],
  ];
  for (let p = 0; p < boards.length; p += 4) {
    const s = pres.addSlide({ masterName: "LIGHT" });
    eyebrow(s, "Appendix", false);
    title(s, `Wall boards to print (${p / 4 + 1} of 3)`, false);
    const gw = (W - 2 * M - 0.75) / 4;
    // Boards are print designs in fixed shapes: show each one whole rather than cropped.
    boards.slice(p, p + 4).forEach(([id, l], i) => image(s, id, l, M + i * (gw + 0.25), 2.1, gw, 4.4, false, "contain"));
  }
}

// Write without folder entries in the ZIP (some cloud drives fail to open those).
pres.write({ outputType: "nodebuffer" }).then(async (buf) => {
  const JSZip = require("jszip");
  const src = await JSZip.loadAsync(buf);
  const zip = new JSZip();
  for (const name of Object.keys(src.files)) {
    const entry = src.files[name];
    if (!entry.dir) zip.file(name, await entry.async("nodebuffer"), { createFolders: false });
  }
  fs.writeFileSync(OUT, await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }));
  const uniq = [...new Set(missing)];
  console.log(`Wrote ${OUT}`);
  console.log(uniq.length ? `Placeholders for ${uniq.length} images: ${uniq.join(", ")}` : "All images in place.");
});

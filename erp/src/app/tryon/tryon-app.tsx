"use client";

import * as React from "react";
import { ArrowLeft, Camera, Check, Download, Image as ImageIcon, Loader2, RefreshCw, Search, Shirt, Sparkles, SwitchCamera, Tv, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { ComboDetail, ComboRow } from "@/components/combo-row";
import type { ComboCard } from "@/lib/combo-server";
import { DEFAULT_STYLE, POCKETS, SLEEVES, TUCKS, sleeveOfVariantName, styleSummary, variantOfSleeve, type TryonStyle } from "@/lib/tryon-style";

/* ───────────────────────── Words [Malayalam, English] ───────────────────────── */

const W = {
  welcome: ["ഞങ്ങളുടെ തുണിയിൽ തയ്ച്ച ഷർട്ട് നിങ്ങളുടെ ഫോട്ടോയിൽ കാണാം", "See a shirt in our fabric on yourself"],
  start: ["തുടങ്ങാം", "Start"],
  garment: ["ഷർട്ട് — ഏത് തരം?", "Shirt — which kind?"],
  fabric: ["തുണി തിരഞ്ഞെടുക്കുക", "Choose a fabric"],
  search: ["പേര്, കോഡ്, നിറം", "Name, code or colour"],
  all: ["എല്ലാം", "All"],
  perMetre: ["/ മീറ്റർ", "/ metre"],
  noMatch: ["ഈ തിരച്ചിലിൽ തുണി ഇല്ല", "No fabric matches"],
  consentTitle: ["ഫോട്ടോയെക്കുറിച്ച്", "About your photo"],
  contactTitle: ["നിങ്ങളുടെ പേരും ഫോൺ നമ്പറും", "Your name and phone"],
  contactWhy: [
    "ഫോട്ടോ ഉണ്ടാക്കുന്നതിന് മുമ്പ് പേരും ഫോൺ നമ്പറും നൽകുക. ഈ തുണിയെക്കുറിച്ച് ഞങ്ങൾ WhatsApp-ൽ ബന്ധപ്പെട്ടേക്കാം. നമ്പർ മറ്റാർക്കും നൽകില്ല.",
    "Please give your name and phone before we make the picture. We may contact you on WhatsApp about this fabric. We never share your number.",
  ],
  contactName: ["പേര്", "Name"],
  contactPhone: ["ഫോൺ നമ്പർ", "Phone number"],
  contactGo: ["തുടരുക — ഉണ്ടാക്കുക", "Continue — create"],
  contactBad: ["പേരും ശരിയായ 10 അക്ക ഫോൺ നമ്പറും നൽകുക.", "Please enter your name and a valid 10-digit phone number."],
  consent: [
    "ഈ പ്രിവ്യൂ ഉണ്ടാക്കാൻ മാത്രമാണ് ഫോട്ടോ ഉപയോഗിക്കുന്നത്. നിങ്ങൾ സ്വയം കടയിലെ ടി.വി.യിൽ കാണിക്കാൻ തിരഞ്ഞെടുത്താലല്ലാതെ ഇത് സ്വകാര്യമാണ് — ആരുമായും പങ്കുവെക്കില്ല. 7 ദിവസത്തിനുള്ളിൽ ഡിലീറ്റ് ചെയ്യും.",
    "Your photo is used only to create this preview. It stays private — shared with no one — unless you choose to show it on the shop screen. It is deleted after 7 days.",
  ],
  agree: ["ശരി, ക്യാമറ തുറക്കുക", "OK, open the camera"],
  gallery: ["ഗാലറിയിൽ നിന്ന്", "Choose from gallery"],
  standHint: ["മുഖവും തോളും വരയ്ക്കുള്ളിൽ വരട്ടെ", "Keep your face and shoulders inside the outline"],
  toBack: ["പിൻ ക്യാമറ", "Back camera"],
  shirtOnly: ["ഷർട്ട് മാത്രം", "Shirt only"],
  shirtPant: ["ഷർട്ട് + പാന്റ്", "Shirt + pant"],
  addPant: ["+ പാന്റ് കൂടി ഇട്ടുനോക്കാം (അതേ ഒരു ഫോട്ടോയിൽ)", "+ Add a pant too (same one picture)"],
  tryThisPant: ["ഈ പാന്റ് ഇട്ടുനോക്കാം", "Try this pant on"],
  pantFabric: ["പാന്റിന്റെ തുണി തിരഞ്ഞെടുക്കുക", "Choose the pant fabric"],
  noPantFabric: ["ഇപ്പോൾ പാന്റ് തുണി (Suiting) ലഭ്യമല്ല", "No pant fabric (Suiting) in stock right now"],
  pantHint: ["പാന്റും കാണാൻ മുട്ടിന് താഴെ വരെ വരുന്ന ഫോട്ടോ എടുക്കൂ", "To see the pant too, take a photo down below the knees"],
  waistHint: ["ഇൻസൈഡ് സ്റ്റൈൽ വേണമെങ്കിൽ അരക്കെട്ട് വരുന്ന ഫോട്ടോ എടുക്കൂ (മുട്ടുവരെ)", "For the tucked-in style, take a photo down to the knees"],
  tuckNote: ["മുഴുവൻ ശരീരം വരുന്ന ഫോട്ടോ എടുത്താൽ ഇൻസൈഡ് സ്റ്റൈൽ കാണിക്കാം.", "If the shirt came out untucked, a photo showing your waist lets us show the tucked-in style."],
  toFront: ["മുൻ ക്യാമറ", "Front camera"],
  capture: ["ഫോട്ടോ എടുക്കുക", "Take photo"],
  retake: ["വീണ്ടും എടുക്കുക", "Retake"],
  usePhoto: ["ഈ ഫോട്ടോ മതി — ഉണ്ടാക്കുക", "Use this photo — create"],
  generating: ["നിങ്ങളുടെ ഷർട്ട് ഉണ്ടാക്കുന്നു…", "Making your shirt…"],
  generatingNote: ["ഏകദേശം 15 സെക്കൻഡ് — ഈ പേജ് അടയ്ക്കരുത്", "About 15 seconds — please keep this page open"],
  sending: ["ഫോട്ടോ അയയ്ക്കുന്നു…", "Sending your photo…"],
  sendingNote: ["ഈ പേജ് അടയ്ക്കരുത്", "Please keep this page open"],
  sendingStuck: ["ഇന്റർനെറ്റ് വേഗത കുറവാണ് — അയയ്ക്കാൻ ശ്രമിക്കുന്നു", "The internet is slow — still trying to send"],
  longer: ["പതിവിലും കുറച്ച് കൂടുതൽ സമയമെടുക്കുന്നു — ഈ പേജ് അടയ്ക്കരുത്", "Taking a little longer than usual — please keep this page open"],
  offline: ["ഇന്റർനെറ്റ് കിട്ടുന്നില്ല. Wi-Fi അല്ലെങ്കിൽ മൊബൈൽ ഡാറ്റ നോക്കുക.", "No internet just now. Please check Wi-Fi or mobile data."],
  stop: ["നിർത്തുക", "Stop"],
  save: ["സേവ് ചെയ്യുക", "Save"],
  share: ["WhatsApp-ൽ അയക്കുക", "Share on WhatsApp"],
  another: ["മറ്റൊരു തുണി നോക്കാം", "Try another fabric"],
  want: ["എനിക്ക് ഇത് വേണം", "I want this"],
  wantNote: ["ഈ സ്ക്രീൻ കൗണ്ടറിൽ കാണിക്കുക", "Show this screen at the counter"],
  tvShow: ["കടയിലെ ടി.വി.യിൽ കാണിക്കട്ടെ?", "Show on the shop TV?"],
  tvShowNote: ["നിങ്ങൾ അമർത്തിയാൽ മാത്രം — 45 സെക്കൻഡ് കാണിക്കും", "Only if you press it — shown for 45 seconds"],
  tvOn: ["കടയിലെ ടി.വി.യിൽ കാണിക്കുന്നു", "Showing on the shop TV"],
  tvRemove: ["ടി.വി.യിൽ നിന്ന് മാറ്റുക", "Remove from TV"],
  wantAsk: ["പേരും ഫോൺ നമ്പറും തരൂ — ഞങ്ങൾ ബന്ധപ്പെടാം", "Your name and phone — we will contact you"],
  name: ["പേര്", "Name"],
  phone: ["ഫോൺ നമ്പർ", "Phone number"],
  send: ["അയക്കുക", "Send"],
  thanks: ["നന്ദി! ഞങ്ങൾ ഉടൻ ബന്ധപ്പെടും.", "Thank you! We will contact you soon."],
  badName: ["പേര് എഴുതുക", "Please type your name"],
  badPhone: ["ശരിയായ 10 അക്ക മൊബൈൽ നമ്പർ എഴുതുക", "Please type a valid 10-digit mobile number"],
  disclaimer: [
    "സ്ക്രീനിലെ നിറം യഥാർത്ഥ തുണിയിൽ നിന്ന് അല്പം വ്യത്യാസപ്പെടാം. ഓർഡർ ചെയ്യുന്നതിന് മുമ്പ് തുണി നേരിട്ട് കാണുക.",
    "Screen colours can differ slightly from the actual cloth. Please see the fabric before ordering.",
  ],
  retry: ["വീണ്ടും ശ്രമിക്കുക", "Try again"],
  back: ["തിരികെ", "Back"],
  close: ["അടയ്ക്കുക", "Close"],
  notCounted: ["ഈ ശ്രമം എണ്ണത്തിൽ കൂട്ടിയിട്ടില്ല.", "This attempt was not counted."],
} as const;

const ERR: Record<string, readonly [string, string]> = {
  limit: ["ഇന്നത്തെ ട്രൈ-ഓൺ കഴിഞ്ഞു. നാളെ വീണ്ടും ശ്രമിക്കുക, അല്ലെങ്കിൽ കൗണ്ടറിൽ ചോദിക്കുക.", "Today's try-ons are used up. Please try again tomorrow, or ask at the counter."],
  network: ["ഇന്റർനെറ്റ് വേഗത കുറവാണ് അല്ലെങ്കിൽ കണക്ഷൻ പോയി. ഒന്നുകൂടി ശ്രമിക്കുക.", "The internet is slow or disconnected. Please try again."],
  timeout: ["ഇതിന് പതിവിലും സമയമെടുത്തു. ഒന്നുകൂടി ശ്രമിക്കുക.", "This took longer than usual. Please try again."],
  // the photo had reached us, so the picture may have been made (and counted): never say "not counted" here
  lost: ["ഫോട്ടോ അയച്ചു, പക്ഷേ മറുപടി കിട്ടിയില്ല. ഇന്റർനെറ്റ് നോക്കി ഒന്നുകൂടി ശ്രമിക്കുക.", "Your photo was sent, but the reply did not reach this phone. Please check the internet and try again."],
  busy: ["സിസ്റ്റം ഇപ്പോൾ തിരക്കിലാണ്. ഒരു മിനിറ്റ് കഴിഞ്ഞ് ശ്രമിക്കുക.", "The system is busy right now. Please try again in a minute."],
  blocked: ["ഈ ഫോട്ടോയിൽ നിന്ന് ഉണ്ടാക്കാൻ കഴിഞ്ഞില്ല. മുഖവും തോളും വ്യക്തമായി കാണുന്ന മറ്റൊരു ഫോട്ടോ എടുക്കുക.", "We could not create a preview from this photo. Please take another with your face and shoulders clearly visible."],
  bad_photo: ["ഫോട്ടോ തുറക്കാൻ കഴിഞ്ഞില്ല. മറ്റൊരു ഫോട്ടോ ശ്രമിക്കുക.", "We could not open that photo. Please try another one."],
  camera: ["ക്യാമറ തുറക്കാൻ അനുവാദം കിട്ടിയില്ല. ബ്രൗസറിൽ ക്യാമറ അനുവദിക്കുക, അല്ലെങ്കിൽ ഗാലറിയിൽ നിന്ന് ഫോട്ടോ തിരഞ്ഞെടുക്കുക.", "Camera access was not allowed. Allow the camera in your browser, or choose a photo from your gallery."],
  no_fabrics: ["ഇപ്പോൾ ട്രൈ ചെയ്യാൻ തുണി ലഭ്യമല്ല. കൗണ്ടറിൽ ചോദിക്കുക.", "No fabrics are available to try right now. Please ask at the counter."],
  fabrics: ["തുണികൾ ലോഡ് ചെയ്യാൻ കഴിഞ്ഞില്ല. ഒന്നുകൂടി ശ്രമിക്കുക.", "Could not load the fabrics. Please try again."],
  unavailable: ["ട്രൈ-ഓൺ ഇപ്പോൾ ലഭ്യമല്ല. കൗണ്ടറിൽ ചോദിക്കുക.", "Try-on is not available right now. Please ask at the counter."],
  off: ["ട്രൈ-ഓൺ ഇപ്പോൾ ലഭ്യമല്ല. കൗണ്ടറിൽ ചോദിക്കുക.", "Try-on is not available right now. Please ask at the counter."],
  shop_limit: ["ക്ഷമിക്കണം, ഇന്നത്തെ ട്രൈ-ഓൺ എല്ലാം കഴിഞ്ഞു. ദയവായി കൗണ്ടറിൽ ചോദിക്കുക — തുണി നേരിട്ട് കാണിച്ചുതരാം.", "Sorry, today's try-ons are all finished. Please ask at the counter — we will show you the fabric in person."],
  budget: ["ക്ഷമിക്കണം, ഇന്നത്തെ ട്രൈ-ഓൺ എല്ലാം കഴിഞ്ഞു. ദയവായി കൗണ്ടറിൽ ചോദിക്കുക — തുണി നേരിട്ട് കാണിച്ചുതരാം.", "Sorry, today's try-ons are all finished. Please ask at the counter — we will show you the fabric in person."],
  generic: ["ഇപ്പോൾ ഉണ്ടാക്കാൻ കഴിഞ്ഞില്ല. ഒന്നുകൂടി ശ്രമിക്കുക.", "We could not create it right now. Please try again."],
  web_limit: [
    "വെബ്സൈറ്റിൽ നിന്നുള്ള സൗജന്യ ട്രൈ-ഓൺ കഴിഞ്ഞു. കൂടുതൽ ട്രൈ ചെയ്യാൻ WhatsApp-ൽ ഒരു കോഡ് ചോദിക്കൂ — അല്ലെങ്കിൽ കടയിൽ വന്ന് QR സ്കാൻ ചെയ്യൂ.",
    "Your free website try-on is used. WhatsApp us for a code to try more — or visit the shop and scan the QR there.",
  ],
  web_day: [
    "ഇന്നത്തെ വെബ്സൈറ്റ് ട്രൈ-ഓൺ എല്ലാം കഴിഞ്ഞു. WhatsApp-ൽ ഒരു കോഡ് ചോദിക്കൂ, അല്ലെങ്കിൽ നാളെ ശ്രമിക്കൂ.",
    "Today's website try-ons are all used. WhatsApp us for a code, or try again tomorrow.",
  ],
};
const isWebBlock = (code: string | null | undefined) => code === "web_limit" || code === "web_day";
const LANG_KEY = "suxus_tryon_lang";
/** both lines on one: "ml · en", or English alone */
const both = (w: readonly [string, string]) => w.filter(Boolean).join(" · ");
const CODE_KEY = "suxus_tryon_code";
const readCode = () => {
  try {
    return localStorage.getItem(CODE_KEY) ?? "";
  } catch {
    return "";
  }
};
const keepCode = (c: string) => {
  try {
    if (c) localStorage.setItem(CODE_KEY, c);
    else localStorage.removeItem(CODE_KEY);
  } catch {
    /* private window: the code works for this visit only */
  }
};
const errOf = (code: string) => ERR[code] ?? ERR.generic;
/** The attempt did not use up one of the day's try-ons (only successes count). */
const NOT_COUNTED = new Set(["network", "timeout", "busy", "blocked", "bad_photo", "generic", "api", "config", "fabric_photo"]);

const VARIANT_ML: Record<string, string> = { "full sleeve": "ഫുൾ കൈ", "half sleeve": "ഹാഫ് കൈ", regular: "സാധാരണ", "loose model": "ലൂസ് മോഡൽ" };
const PANT_VARIANTS = ["Regular", "Loose model"];

type Fabric = { id: number; code: string; name: string; colour: string | null; colourFamily: string | null; pattern: string | null; hex: string | null; rate: number; thumb: string; photo: string; /** pant cloth (Suiting) */ forPant?: boolean };
type Step = "welcome" | "garment" | "fabric" | "pantFabric" | "consent" | "camera" | "preview" | "contact" | "generating" | "result" | "error";

/* ───────────────────────── Sending ───────────────────────── */

/** sent = share of the photo that has left the phone (0–1); 1 = all of it, the picture is being made */
type Progress = { sent: number; stuck: boolean };
class SendError extends Error {
  constructor(readonly code: "network" | "lost") {
    super(code);
  }
}
/** nothing more of the photo has gone out for this long → give up; the server has not got it, so nothing is made or counted */
const STALL_MS = 20_000;
/** after the photo is sent: a little more than the server's own limit (120 s) */
const REPLY_MS = 125_000;

/** POST with upload progress (fetch cannot report it). Rejects early when the photo is not getting out. */
function send(fd: FormData, onProgress: (p: Progress) => void, signal: AbortSignal) {
  return new Promise<{ ok: boolean; [k: string]: unknown }>((resolve, reject) => {
    const x = new XMLHttpRequest();
    let sent = 0;
    let last = Date.now();
    const done = (f: () => void) => {
      clearInterval(watch);
      signal.removeEventListener("abort", stop);
      f();
    };
    const giveUp = (code: SendError["code"]) => done(() => (reject(new SendError(code)), x.abort()));
    const stop = () => giveUp(sent < 1 ? "network" : "lost");
    const watch = setInterval(() => {
      const idle = Date.now() - last;
      if (sent < 1) {
        if (idle > STALL_MS) giveUp("network");
        else onProgress({ sent, stuck: idle > 6_000 });
      } else if (idle > REPLY_MS) giveUp("lost");
    }, 1000);
    const moved = (to: number) => {
      if (to <= sent) return;
      sent = to;
      last = Date.now();
      onProgress({ sent, stuck: false });
    };
    x.upload.onprogress = (e) => e.lengthComputable && moved(Math.min(0.99, e.loaded / e.total));
    x.upload.onload = () => moved(1);
    x.onload = () =>
      done(() => {
        try {
          resolve(JSON.parse(x.responseText));
        } catch {
          resolve({ ok: false, error: "generic" });
        }
      });
    x.onerror = () => giveUp(sent < 1 ? "network" : "lost");
    signal.addEventListener("abort", stop);
    x.open("POST", "/api/tryon/generate");
    x.send(fd);
  });
}

/* ───────────────────────── App ───────────────────────── */

export function TryOnApp({ phone, variants }: { phone: string; variants: string[] }) {
  // English first; Malayalam is one tap away, and this phone keeps the choice
  const [lang, setLang] = React.useState<"ml" | "en">("en");
  React.useEffect(() => {
    try {
      if (localStorage.getItem(LANG_KEY) === "ml") setLang("ml");
    } catch {
      /* private window: English */
    }
  }, []);
  const switchLang = () => {
    const to = lang === "ml" ? "en" : "ml";
    setLang(to);
    try {
      localStorage.setItem(LANG_KEY, to);
    } catch {
      /* private window: for this visit only */
    }
  };
  /** [main line, small second line]: Malayalam with the English below it; English stands alone */
  const t = (w: readonly [string, string]): [string, string] => (lang === "ml" ? [w[0], w[1]] : [w[1], ""]);
  const [step, setStep] = React.useState<Step>("welcome");
  const [variant, setVariant] = React.useState<string | null>(null);
  const [fabric, setFabric] = React.useState<Fabric | null>(null);
  /** shirt only, or shirt + pant in the same ONE image (with the styling choices) */
  const [outfit, setOutfit] = React.useState<"shirt" | "shirt_pant">("shirt");
  const [pantFabric, setPantFabric] = React.useState<Fabric | null>(null);
  const [pantVariant, setPantVariant] = React.useState("Regular");
  const [resultPant, setResultPant] = React.useState<{ f: Fabric; variant: string } | null>(null);
  const [fabrics, setFabrics] = React.useState<Fabric[] | null>(null);
  const [fabricErr, setFabricErr] = React.useState<string | null>(null);
  const [photo, setPhoto] = React.useState<{ blob: Blob; url: string } | null>(null);
  const [left, setLeft] = React.useState<{ left: number; limit: number } | null>(null);
  const [result, setResult] = React.useState<{ url: string } | null>(null);
  const [progress, setProgress] = React.useState<Progress>({ sent: 0, stuck: false });
  const stopper = React.useRef<AbortController | null>(null);
  const [error, setError] = React.useState<{ code: string; back: Step } | null>(null);
  const [want, setWant] = React.useState(false);
  /** why no try-on can be made now (Settings > Try-on: off / monthly cap / whole shop per day / this phone's limit) */
  const [blocked, setBlocked] = React.useState<string | null>(null);
  /** styling chips (sleeve / tuck / pocket) — shown when switched on for customers, or for owner / partner testing */
  const [stylesOn, setStylesOn] = React.useState(false);
  const [style, setStyle] = React.useState<TryonStyle>(DEFAULT_STYLE);
  /** the style the shown result was made with (for the result screen and the share caption) */
  const [resultStyle, setResultStyle] = React.useState<TryonStyle | null>(null);
  const withPant = stylesOn && outfit === "shirt_pant";

  /** website lock: a WhatsApp code (kept on this phone) and the shop's WhatsApp number */
  const [code, setCode] = React.useState("");
  const [whatsapp, setWhatsapp] = React.useState<string | null>(null);
  /** website visitor (not the shop QR, no code): name + phone asked once before the free try-on */
  const [via, setVia] = React.useState<string>("shop");
  const [contact, setContact] = React.useState<{ name: string; phone: string } | null>(null);
  const loadStatus = React.useCallback(async (tryCode?: string) => {
    try {
      const q = new URLSearchParams();
      // the shop QR's key (?s=): marks this phone as in the shop; then taken out of the address bar
      const s = new URLSearchParams(window.location.search).get("s");
      if (s) q.set("s", s);
      const c = tryCode ?? readCode();
      if (c) q.set("code", c);
      const r = await fetch(`/api/tryon/status${q.size ? `?${q}` : ""}`, { cache: "no-store" });
      const j = await r.json();
      if (s) window.history.replaceState(null, "", window.location.pathname);
      if (j.ok) {
        setLeft({ left: j.left, limit: j.limit });
        setBlocked(j.blocked ?? null);
        setStylesOn(!!j.styles);
        setWhatsapp(j.whatsapp ?? null);
        setVia(j.via ?? "shop");
        const good = j.via === "code" ? c : "";
        setCode(good);
        keepCode(good);
        return { codeOk: !!c && j.via === "code" };
      } else if (j.error === "unavailable") setError({ code: "unavailable", back: "welcome" });
    } catch {
      /* the counter just stays hidden */
    }
    return { codeOk: false };
  }, []);
  const loadFabrics = React.useCallback(async () => {
    setFabricErr(null);
    try {
      const r = await fetch("/api/tryon/fabrics", { cache: "no-store" });
      const j = await r.json();
      if (!j.ok) throw new Error();
      setFabrics(j.fabrics);
      if (!j.fabrics.length) setFabricErr("no_fabrics");
    } catch {
      setFabricErr("fabrics");
    }
  }, []);
  React.useEffect(() => {
    void loadStatus();
    void loadFabrics();
  }, [loadStatus, loadFabrics]);

  const fail = (code: string, back: Step) => {
    setError({ code, back });
    setStep("error");
  };

  const generate = async (blob: Blob, f: Fabric, who = contact) => {
    if (!variant) return setStep("garment");
    if (via === "web" && !who) return setStep("contact");
    if (blocked && blocked !== "limit") return fail(blocked, "result");
    if (left && left.left <= 0) return fail("limit", "result");
    setProgress({ sent: 0, stuck: false });
    setStep("generating");
    stopper.current = new AbortController();
    const fd = new FormData();
    fd.append("photo", blob, "photo.jpg");
    fd.append("fabricId", String(f.id));
    fd.append("variant", stylesOn ? variantOfSleeve(style.sleeve) : variant);
    if (code) fd.append("code", code);
    if (via === "web" && who) {
      fd.append("leadName", who.name);
      fd.append("leadPhone", who.phone);
    }
    // one press = one image: the chosen style only changes the words of that one request
    if (stylesOn) {
      fd.append("sleeve", style.sleeve);
      fd.append("tuck", style.tuck);
      fd.append("pocket", style.pocket);
      if (withPant && pantFabric) {
        fd.append("pantFabricId", String(pantFabric.id));
        fd.append("pantVariant", pantVariant);
      }
    }
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const j = (await send(fd, setProgress, stopper.current.signal)) as any;
      if (typeof j.left === "number") setLeft({ left: j.left, limit: j.limit });
      if ("blocked" in j) setBlocked(j.blocked ?? null);
      if (j.error === "contact") return (setContact(null), setStep("contact"));
      if (!j.ok) return fail(j.error ?? "generic", j.error === "blocked" || j.error === "bad_photo" ? "camera" : "preview");
      setResult({ url: j.image });
      setResultStyle(stylesOn ? style : null);
      setResultPant(withPant && pantFabric ? { f: pantFabric, variant: pantVariant } : null);
      setWant(false);
      setStep("result");
    } catch (e) {
      const why = e instanceof SendError ? e.code : "network";
      // the picture may have been made all the same: show the true number left
      if (why !== "network") void loadStatus();
      fail(why, "preview");
    }
  };

  const counter = left && (
    <p className="text-center text-sm text-muted-foreground" data-testid="tryon-counter">
      {lang === "ml" ? (
        <>
          <span className="font-ml">ഇന്ന് {left.limit}-ൽ {left.left} ട്രൈ-ഓൺ ബാക്കി</span> · {left.left} of {left.limit} try-ons left
        </>
      ) : (
        <>
          {left.left} of {left.limit} try-ons left
        </>
      )}
    </p>
  );

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <div className="mx-auto flex min-h-dvh w-full max-w-md flex-col px-4 pb-6">
        {/* Header */}
        <header className="flex items-start justify-between gap-2 border-b py-3">
          <div className="min-w-0">
            <p className="font-display text-lg leading-tight font-semibold tracking-[0.14em] text-primary">SUXUS HERITAGE TAILOR</p>
            <p className="text-xs text-muted-foreground">
              Pallikkal Bazar · <a href={`tel:${phone.split("|")[0].replace(/\s/g, "")}`}>{phone}</a>
            </p>
          </div>
          <button
            type="button"
            onClick={switchLang}
            className="shrink-0 rounded-full border bg-card px-3 py-1.5 text-sm font-medium"
            aria-label="Language"
            data-testid="lang-toggle"
          >
            {lang === "ml" ? "English" : "മലയാളം"}
          </button>
        </header>

        <main className="flex flex-1 flex-col pt-4">
          {step === "welcome" && (
            <div className="flex flex-1 flex-col items-center justify-center gap-6 text-center">
              <div className="grid size-20 place-items-center rounded-full bg-primary/10 text-primary">
                <Shirt className="size-10" />
              </div>
              <Title w={t(W.welcome)} lang={lang} big />
              {blocked && blocked !== "limit" ? (
                // finished for today / switched off: a polite note instead of Start
                <div className="grid gap-3">
                  <div className="rounded-2xl border bg-card p-4" data-testid="tryon-closed">
                    <p className={cn("text-lg leading-relaxed", lang === "ml" && "font-ml")}>{t(errOf(blocked))[0]}</p>
                    <p className="empty:hidden mt-1 text-sm text-muted-foreground">{t(errOf(blocked))[1]}</p>
                  </div>
                  {isWebBlock(blocked) && <WebCode lang={lang} whatsapp={whatsapp} onCode={loadStatus} />}
                </div>
              ) : (
                <>
                  {counter}
                  <Big onClick={() => setStep("garment")} testid="start">
                    <Label w={t(W.start)} lang={lang} />
                  </Big>
                </>
              )}
            </div>
          )}

          {step === "garment" && (
            <div className="grid gap-4">
              <Title w={t(W.garment)} lang={lang} />
              {stylesOn && (
                <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="What to try" data-testid="outfit">
                  {(
                    [
                      ["shirt", W.shirtOnly],
                      ["shirt_pant", W.shirtPant],
                    ] as const
                  ).map(([v, w]) => (
                    <button
                      key={v}
                      type="button"
                      role="radio"
                      aria-checked={outfit === v}
                      data-value={v}
                      onClick={() => setOutfit(v)}
                      className={cn("min-h-12 rounded-xl border-2 px-2 leading-tight", outfit === v ? "border-primary bg-primary text-primary-foreground" : "bg-card")}
                    >
                      <Label w={t(w)} lang={lang} small />
                    </button>
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3">
                {variants.map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => {
                      setVariant(v);
                      setStyle((x) => ({ ...x, sleeve: sleeveOfVariantName(v) }));
                      setStep("fabric");
                    }}
                    data-testid={`variant-${v}`}
                    className={cn("flex min-h-36 flex-col items-center justify-center gap-2 rounded-2xl border-2 bg-card p-3", variant === v && "border-primary")}
                  >
                    <SleeveIcon half={/half/i.test(v)} />
                    <Label w={t([VARIANT_ML[v.toLowerCase()] ?? v, v])} lang={lang} />
                  </button>
                ))}
              </div>
              <BackLink onClick={() => setStep("welcome")} w={t(W.back)} />
            </div>
          )}

          {step === "fabric" && (
            <FabricStep
              fabrics={fabrics && fabrics.filter((f) => !f.forPant)}
              err={fabricErr}
              lang={lang}
              t={t}
              onRetry={loadFabrics}
              onBack={() => setStep("garment")}
              onPick={(f) => {
                setFabric(f);
                if (withPant) return setStep("pantFabric");
                // "Try another fabric": the same photo, straight to the new shirt
                if (photo) {
                  if (stylesOn) setStep("preview");
                  else void generate(photo.blob, f);
                } else setStep("consent");
              }}
            />
          )}

          {step === "pantFabric" && (
            <FabricStep
              title={W.pantFabric}
              fabrics={fabrics && fabrics.filter((f) => f.forPant)}
              err={fabricErr}
              emptyNote={W.noPantFabric}
              lang={lang}
              t={t}
              onRetry={loadFabrics}
              onBack={() => {
                if (!pantFabric) setOutfit("shirt");
                setStep(photo ? "preview" : "fabric");
              }}
              onPick={(f) => {
                setPantFabric(f);
                setStep(photo ? "preview" : "consent");
              }}
            />
          )}

          {step === "consent" && (
            <div className="flex flex-1 flex-col justify-center gap-5">
              <Title w={t(W.consentTitle)} lang={lang} />
              <div className="rounded-2xl border bg-card p-4" data-testid="consent">
                <p className={cn("text-base leading-relaxed", lang === "ml" && "font-ml")}>{t(W.consent)[0]}</p>
                <p className="empty:hidden mt-2 text-sm text-muted-foreground">{t(W.consent)[1]}</p>
              </div>
              <Big onClick={() => setStep("camera")} testid="agree">
                <Camera className="size-5" /> <Label w={t(W.agree)} lang={lang} />
              </Big>
              <BackLink onClick={() => setStep("fabric")} w={t(W.back)} />
            </div>
          )}

          {step === "camera" && (
            <CameraStep
              lang={lang}
              t={t}
              waistHint={stylesOn}
              pantHint={withPant}
              onPhoto={(blob) => {
                setPhoto((p) => {
                  if (p) URL.revokeObjectURL(p.url);
                  return { blob, url: URL.createObjectURL(blob) };
                });
                setStep("preview");
              }}
              onDenied={() => fail("camera", "camera")}
              onBadFile={() => fail("bad_photo", "camera")}
              onBack={() => setStep("fabric")}
            />
          )}

          {step === "preview" && photo && fabric && !stylesOn && (
            <div className="grid gap-4">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.url} alt="" className="aspect-[3/4] w-full rounded-2xl bg-muted object-contain" data-testid="preview-image" />
              <FabricChip f={fabric} variant={variant} lang={lang} />
              {counter}
              <Big onClick={() => void generate(photo.blob, fabric)} testid="use-photo">
                <Sparkles className="size-5" /> <Label w={t(W.usePhoto)} lang={lang} />
              </Big>
              <Big variant="outline" onClick={() => setStep("camera")}>
                <RefreshCw className="size-5" /> <Label w={t(W.retake)} lang={lang} />
              </Big>
              <Combos fabricId={fabric.id} sleeve={variant} lang={lang} closeWord={t(W.close)[0]} />
            </div>
          )}

          {step === "preview" && photo && fabric && stylesOn && (
            // Style screen: fabric above, the three choices, the summary, then Create — on one phone screen
            <div className={cn("grid", withPant ? "gap-2" : "gap-3")} data-testid="style-screen">
              <div className="flex items-stretch gap-3">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={photo.url} alt="" className={cn("aspect-[3/4] shrink-0 rounded-xl bg-muted object-cover", withPant ? "w-16" : "w-20")} data-testid="preview-image" />
                <div className="grid min-w-0 flex-1 content-between gap-1">
                  {withPant && pantFabric ? (
                    // shirt + pant: both cloths, compact, each tappable to change
                    <div className="grid gap-1">
                      <MiniFabric f={fabric} label={lang === "ml" ? "ഷർട്ട്" : "Shirt"} onClick={() => setStep("fabric")} />
                      <div className="flex items-stretch gap-1">
                        <div className="min-w-0 flex-1">
                          <MiniFabric f={pantFabric} label={lang === "ml" ? "പാന്റ്" : "Pant"} onClick={() => setStep("pantFabric")} />
                        </div>
                        <button
                          type="button"
                          onClick={() => (setOutfit("shirt"), setPantFabric(null))}
                          className="w-11 shrink-0 rounded-xl border bg-card text-lg text-muted-foreground"
                          aria-label="Remove the pant"
                          data-testid="remove-pant"
                        >
                          ×
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button type="button" onClick={() => setStep("fabric")} className="text-left" aria-label="Change fabric">
                      <FabricChip f={fabric} variant={null} lang={lang} />
                    </button>
                  )}
                  <button type="button" onClick={() => setStep("camera")} className="inline-flex w-fit items-center gap-1 text-xs text-muted-foreground underline">
                    <RefreshCw className="size-3" /> {both(t(W.retake))}
                  </button>
                </div>
              </div>
              {withPant && pantFabric && (
                <div className="grid gap-1" data-testid="pant-choice">
                  <ChipRow
                    title={["പാന്റ്", "Pant"]}
                    lang={lang}
                    items={PANT_VARIANTS.map((v) => ({ v, ml: VARIANT_ML[v.toLowerCase()] ?? v, en: v }))}
                    value={pantVariant}
                    onChange={setPantVariant}
                    testid="chips-pant" compact={withPant}
                  />
                </div>
              )}
              <ChipRow title={["കൈ", "Sleeve"]} lang={lang} items={SLEEVES} value={style.sleeve} onChange={(sleeve) => (setStyle((x) => ({ ...x, sleeve })), setVariant(variantOfSleeve(sleeve)))} testid="chips-sleeve" compact={withPant} />
              <ChipRow title={["ഇടൽ", "Tuck"]} lang={lang} items={TUCKS} value={style.tuck} onChange={(tuck) => setStyle((x) => ({ ...x, tuck }))} testid="chips-tuck" compact={withPant} />
              <ChipRow title={["പോക്കറ്റ്", "Pocket"]} lang={lang} items={POCKETS} value={style.pocket} onChange={(pocket) => setStyle((x) => ({ ...x, pocket }))} testid="chips-pocket" compact={withPant} />
              <p className={cn("rounded-xl bg-muted px-3 py-2 text-center text-sm font-medium", lang === "ml" && "font-ml")} data-testid="style-summary">
                {styleSummary(style, lang)}
              </p>
              {counter}
              <Big onClick={() => void generate(photo.blob, fabric)} testid="use-photo">
                <Sparkles className="size-5" /> <Label w={t(W.usePhoto)} lang={lang} />
              </Big>
              {!withPant && (
                <button
                  type="button"
                  onClick={() => (setOutfit("shirt_pant"), setStep("pantFabric"))}
                  className="flex min-h-12 items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary/60 bg-card px-3 font-medium"
                  data-testid="add-pant"
                >
                  <Label w={t(W.addPant)} lang={lang} small />
                </button>
              )}
              {!withPant && (
                <Combos
                  fabricId={fabric.id}
                  sleeve={style.sleeve}
                  lang={lang}
                  closeWord={t(W.close)[0]}
                  tryWord={t(W.tryThisPant)}
                  onTry={(id) => {
                    const f = fabrics?.find((x) => x.id === id && x.forPant);
                    if (!f) return false;
                    setOutfit("shirt_pant");
                    setPantFabric(f);
                    return true;
                  }}
                />
              )}
            </div>
          )}

          {step === "contact" && photo && fabric && (
            <ContactStep
              lang={lang}
              t={t}
              onBack={() => setStep("preview")}
              onDone={(who) => {
                setContact(who);
                void generate(photo.blob, fabric, who);
              }}
            />
          )}

          {step === "generating" && fabric && (
            <Generating progress={progress} onStop={() => stopper.current?.abort()} lang={lang} t={t} fabric={fabric} variant={variant} styleText={stylesOn ? styleSummary(style, lang) + (withPant && pantFabric ? ` · ${lang === "ml" ? "പാന്റ്" : "Pant"} ${pantFabric.code}` : "") : null} />
          )}

          {step === "result" && result && fabric && (
            <div className="grid gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={result.url} alt="" className="w-full rounded-2xl border shadow-sm" data-testid="result-image" />
              <FabricChip f={fabric} variant={resultStyle ? null : variant} lang={lang} />
              {resultPant && <FabricChip f={resultPant.f} variant={resultPant.variant} lang={lang} />}
              {resultStyle && (
                <p className={cn("text-center text-sm font-medium", lang === "ml" && "font-ml")} data-testid="result-style">
                  {styleSummary(resultStyle, lang)}
                </p>
              )}
              {resultStyle?.tuck === "tucked" && (
                <p className={cn("rounded-xl border border-dashed px-3 py-2 text-xs text-muted-foreground", lang === "ml" && "font-ml")} data-testid="tuck-note">
                  {both(t(W.tuckNote))}
                </p>
              )}
              {!resultPant && <Combos fabricId={fabric.id} sleeve={resultStyle?.sleeve ?? variant} lang={lang} closeWord={t(W.close)[0]} />}
              <p className="rounded-xl bg-muted px-3 py-2 text-sm" data-testid="disclaimer">
                <span className={cn("block", lang === "ml" && "font-ml")}>{t(W.disclaimer)[0]}</span>
                <span className="empty:hidden block text-xs text-muted-foreground">{t(W.disclaimer)[1]}</span>
              </p>
              <TvChoice key={result.url} lang={lang} t={t} image={result.url} />
              {want ? (
                <WantForm lang={lang} t={t} fabric={fabric} image={result.url} />
              ) : (
                <Big variant="gold" onClick={() => setWant(true)} testid="want">
                  <Check className="size-5" /> <Label w={t(W.want)} lang={lang} />
                </Big>
              )}
              <div className="grid grid-cols-2 gap-2">
                <Big variant="outline" onClick={() => void saveImage(result.url, fabric.code)}>
                  <Download className="size-5" /> <Label w={t(W.save)} lang={lang} small />
                </Big>
                <Big variant="outline" onClick={() => void shareImage(result.url, fabric, phone, resultStyle, resultPant?.f ?? null, lang)}>
                  <WhatsAppIcon /> <Label w={t(W.share)} lang={lang} small />
                </Big>
              </div>
              {counter}
              {left && left.left > 0 && (
                <Big variant="outline" onClick={() => setStep("fabric")} testid="another">
                  <Shirt className="size-5" /> <Label w={t(W.another)} lang={lang} />
                </Big>
              )}
            </div>
          )}

          {step === "error" && error && (
            <div className="flex flex-1 flex-col justify-center gap-4 text-center" data-testid="tryon-error">
              <div className="mx-auto grid size-16 place-items-center rounded-full bg-warning/15 text-warning">
                <X className="size-8" />
              </div>
              <p className={cn("text-lg leading-relaxed font-medium", lang === "ml" && "font-ml")}>{t(errOf(error.code))[0]}</p>
              <p className="empty:hidden text-sm text-muted-foreground">{t(errOf(error.code))[1]}</p>
              {NOT_COUNTED.has(error.code) && <p className="text-xs text-muted-foreground">{both(t(W.notCounted))}</p>}
              {counter}
              {!["limit", "unavailable", "off", "shop_limit", "budget", "web_limit", "web_day"].includes(error.code) && (
                <Big
                  onClick={() => {
                    if (error.back === "preview" && photo && fabric) void generate(photo.blob, fabric);
                    else setStep(error.back);
                  }}
                  testid="retry"
                >
                  <RefreshCw className="size-5" /> <Label w={t(W.retry)} lang={lang} />
                </Big>
              )}
              {isWebBlock(error.code) && (
                <WebCode
                  lang={lang}
                  whatsapp={whatsapp}
                  onCode={async (c) => {
                    const r = await loadStatus(c);
                    if (r.codeOk) setStep(photo && fabric ? "preview" : "welcome");
                    return r;
                  }}
                />
              )}
              {error.code === "camera" && <GalleryButton lang={lang} t={t} onPhoto={(b) => (setPhoto({ blob: b, url: URL.createObjectURL(b) }), setStep("preview"))} onBad={() => fail("bad_photo", "camera")} />}
              {result && ["limit", "shop_limit", "budget", "web_limit", "web_day"].includes(error.code) && <BackLink onClick={() => setStep("result")} w={t(W.back)} />}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

/* ───────────────────────── Steps ───────────────────────── */

function FabricStep({
  title = W.fabric,
  emptyNote,
  fabrics,
  err,
  lang,
  t,
  onRetry,
  onBack,
  onPick,
}: {
  title?: readonly [string, string];
  /** shown when this list has no fabric at all */
  emptyNote?: readonly [string, string];
  fabrics: Fabric[] | null;
  err: string | null;
  lang: "ml" | "en";
  t: (w: readonly [string, string]) => [string, string];
  onRetry: () => void;
  onBack: () => void;
  onPick: (f: Fabric) => void;
}) {
  const [q, setQ] = React.useState("");
  const [family, setFamily] = React.useState<string | null>(null);
  const [pattern, setPattern] = React.useState<string | null>(null);
  const families = [...new Set((fabrics ?? []).map((f) => f.colourFamily).filter((x): x is string => !!x))].sort();
  const patterns = [...new Set((fabrics ?? []).map((f) => f.pattern).filter((x): x is string => !!x))].sort();
  const shown = (fabrics ?? []).filter((f) => {
    const s = q.trim().toLowerCase();
    if (s && ![f.name, f.code, f.colour, f.colourFamily].some((x) => x?.toLowerCase().includes(s))) return false;
    if (family && f.colourFamily !== family) return false;
    if (pattern && f.pattern !== pattern) return false;
    return true;
  });
  return (
    <div className="grid gap-3">
      <Title w={t(title)} lang={lang} />
      {!err && fabrics && fabrics.length === 0 && emptyNote && <p className={cn("py-6 text-center", lang === "ml" && "font-ml")}>{both(t(emptyNote))}</p>}
      {err ? (
        <div className="grid gap-3 py-6 text-center" data-testid="tryon-error">
          <p className={cn("text-lg font-medium", lang === "ml" && "font-ml")}>{t(errOf(err))[0]}</p>
          <p className="empty:hidden text-sm text-muted-foreground">{t(errOf(err))[1]}</p>
          {err !== "no_fabrics" && (
            <Big onClick={onRetry}>
              <RefreshCw className="size-5" /> <Label w={t(W.retry)} lang={lang} />
            </Big>
          )}
        </div>
      ) : !fabrics ? (
        <div className="grid place-items-center py-16">
          <Loader2 className="size-8 animate-spin text-muted-foreground" />
        </div>
      ) : (
        <>
          <label className="flex h-12 items-center gap-2 rounded-xl border bg-card px-3">
            <Search className="size-5 text-muted-foreground" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={both(t(W.search))} className="h-full flex-1 bg-transparent text-base outline-none" aria-label="Search fabrics" />
          </label>
          {(families.length > 1 || patterns.length > 1) && (
            <div className="-mx-4 flex gap-1.5 overflow-x-auto px-4 pb-1">
              <Chip on={!family && !pattern} onClick={() => (setFamily(null), setPattern(null))}>
                {t(W.all)[0]}
              </Chip>
              {families.map((f) => (
                <Chip key={f} on={family === f} onClick={() => setFamily(family === f ? null : f)}>
                  {f}
                </Chip>
              ))}
              {patterns.map((p) => (
                <Chip key={p} on={pattern === p} onClick={() => setPattern(pattern === p ? null : p)}>
                  {p}
                </Chip>
              ))}
            </div>
          )}
          {shown.length === 0 && <p className="py-8 text-center text-muted-foreground">{both(t(W.noMatch))}</p>}
          <div className="grid grid-cols-2 gap-3" data-testid="fabric-grid">
            {shown.map((f) => (
              <button key={f.id} type="button" onClick={() => onPick(f)} className="overflow-hidden rounded-2xl border bg-card text-left shadow-xs active:scale-[.98]" data-testid="fabric-card">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={f.thumb} alt="" loading="lazy" className="aspect-square w-full object-cover" />
                <div className="grid gap-0.5 p-2">
                  <p className="truncate text-sm font-medium">{f.name}</p>
                  <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {f.hex && <span className="inline-block size-3 shrink-0 rounded-full border" style={{ background: f.hex }} />}
                    <span className="truncate">
                      {f.code}
                      {f.colour ? ` · ${f.colour}` : ""}
                    </span>
                  </p>
                  {f.rate > 0 && (
                    <p className="text-sm font-semibold tabular-nums">
                      ₹{f.rate} <span className="text-xs font-normal text-muted-foreground">{t(W.perMetre)[0]}</span>
                    </p>
                  )}
                </div>
              </button>
            ))}
          </div>
        </>
      )}
      <BackLink onClick={onBack} w={t(W.back)} />
    </div>
  );
}

const CAM_KEY = "suxus_tryon_camera";
type Facing = "user" | "environment";
const savedFacing = (): Facing => {
  try {
    return localStorage.getItem(CAM_KEY) === "environment" ? "environment" : "user";
  } catch {
    return "user";
  }
};

function CameraStep({
  lang,
  t,
  waistHint = false,
  pantHint = false,
  onPhoto,
  onDenied,
  onBadFile,
  onBack,
}: {
  lang: "ml" | "en";
  t: (w: readonly [string, string]) => [string, string];
  /** styling chips are on: say how to get the tucked-in look */
  waistHint?: boolean;
  /** shirt + pant: the photo must show the legs */
  pantHint?: boolean;
  onPhoto: (b: Blob) => void;
  onDenied: () => void;
  onBadFile: () => void;
  onBack: () => void;
}) {
  const video = React.useRef<HTMLVideoElement>(null);
  const [ready, setReady] = React.useState(false);
  // Front (selfie) by default; the last choice on this phone is remembered
  const [facing, setFacing] = React.useState<Facing>("user");
  React.useEffect(() => setFacing(savedFacing()), []);
  /** bumped when the phone is turned: the stream is opened again so its frames follow the new orientation */
  const [turns, setTurns] = React.useState(0);
  const denied = React.useRef(onDenied);
  denied.current = onDenied;

  React.useEffect(() => {
    let t: ReturnType<typeof setTimeout> | null = null;
    const turned = () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => setTurns((n) => n + 1), 350);
    };
    const so = typeof screen !== "undefined" ? screen.orientation : undefined;
    so?.addEventListener?.("change", turned);
    window.addEventListener("orientationchange", turned);
    return () => {
      if (t) clearTimeout(t);
      so?.removeEventListener?.("change", turned);
      window.removeEventListener("orientationchange", turned);
    };
  }, []);

  React.useEffect(() => {
    let stream: MediaStream | null = null;
    let live = true;
    setReady(false);
    (async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error("no camera");
        const portrait = typeof window !== "undefined" && window.innerHeight >= window.innerWidth;
        const want = (f: Facing): MediaStreamConstraints => ({
          // ask for a frame shaped like the screen; the browser hands back frames upright for the current orientation
          video: { facingMode: { ideal: f }, width: { ideal: portrait ? 1440 : 1920 }, height: { ideal: portrait ? 1920 : 1440 } },
          audio: false,
        });
        stream = await navigator.mediaDevices.getUserMedia(want(facing)).catch(async (e) => {
          // a phone without a back camera (or a laptop): any camera rather than none
          if ((e as Error).name === "OverconstrainedError" || (e as Error).name === "NotFoundError") return navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          throw e;
        });
        if (!live) return stream.getTracks().forEach((tr) => tr.stop());
        if (video.current) {
          video.current.srcObject = stream;
          await video.current.play().catch(() => {});
          setReady(true);
        }
      } catch {
        if (live) denied.current();
      }
    })();
    return () => {
      live = false;
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [facing, turns]);

  const flip = () => {
    const next: Facing = facing === "user" ? "environment" : "user";
    try {
      localStorage.setItem(CAM_KEY, next);
    } catch {
      /* not remembered — still switches */
    }
    setFacing(next);
  };

  const capture = () => {
    const v = video.current;
    if (!v || !v.videoWidth) return;
    // Exactly what the preview box shows: the centre 3:4 portrait crop of the (upright) frame, at most 1280 px tall.
    // Drawn as the camera sees it — never mirrored, even though the selfie preview is shown like a mirror.
    const vw = v.videoWidth;
    const vh = v.videoHeight;
    const cw = Math.min(vw, (vh * 3) / 4);
    const ch = (cw * 4) / 3;
    const scale = Math.min(1, 1280 / ch);
    const c = document.createElement("canvas");
    c.width = Math.round(cw * scale);
    c.height = Math.round(ch * scale);
    c.getContext("2d")!.drawImage(v, (vw - cw) / 2, (vh - ch) / 2, cw, ch, 0, 0, c.width, c.height);
    c.toBlob((b) => b && onPhoto(b), "image/jpeg", 0.9);
  };

  const front = facing === "user";
  return (
    <div className="grid gap-3 landscape:grid-cols-[auto_1fr] landscape:items-center">
      {/* portrait: full width · landscape: as tall as the screen allows, buttons beside it */}
      <div className="relative mx-auto aspect-[3/4] w-full overflow-hidden rounded-2xl bg-black landscape:h-[calc(100dvh-7rem)] landscape:w-auto">
        <video ref={video} playsInline muted autoPlay className={cn("absolute inset-0 size-full object-cover", front && "-scale-x-100")} data-testid="camera-video" data-facing={facing} />
        {/* where to stand: head and shoulders */}
        <svg viewBox="0 0 300 400" className="pointer-events-none absolute inset-0 size-full" aria-hidden>
          <ellipse cx="150" cy="140" rx="62" ry="80" fill="none" stroke="rgba(255,255,255,.75)" strokeWidth="3" strokeDasharray="10 8" />
          <path d="M40 400 C 45 300, 95 262, 150 258 C 205 262, 255 300, 260 400" fill="none" stroke="rgba(255,255,255,.75)" strokeWidth="3" strokeDasharray="10 8" />
        </svg>
        {!ready && (
          <div className="absolute inset-0 grid place-items-center">
            <Loader2 className="size-8 animate-spin text-white/70" />
          </div>
        )}
        {/* Front / back camera: large, top corner — well away from the capture button */}
        <button
          type="button"
          onClick={flip}
          aria-label={front ? "Use the back camera" : "Use the front camera"}
          data-testid="camera-switch"
          className="absolute top-3 right-3 flex min-h-14 min-w-14 items-center justify-center gap-2 rounded-full bg-black/55 py-2 pr-4 pl-3 text-white shadow-lg backdrop-blur active:scale-95 landscape:top-2 landscape:right-2 landscape:px-3"
        >
          <SwitchCamera className="size-7" />
          <span className="flex flex-col text-left leading-tight landscape:hidden">
            <span className={cn("text-sm font-semibold", lang === "ml" && "font-ml")}>{t(front ? W.toBack : W.toFront)[0]}</span>
            <span className="empty:hidden text-[10px] opacity-80">{t(front ? W.toBack : W.toFront)[1]}</span>
          </span>
        </button>
        <p className={cn("absolute inset-x-0 bottom-2 px-3 text-center text-sm text-white drop-shadow landscape:text-[11px]", lang === "ml" && "font-ml")}>{t(W.standHint)[0]}</p>
      </div>
      <div className="grid gap-3">
        <Big onClick={capture} disabled={!ready} testid="capture">
          <Camera className="size-5" /> <Label w={t(W.capture)} lang={lang} />
        </Big>
        <GalleryButton lang={lang} t={t} onPhoto={onPhoto} onBad={onBadFile} />
        {waistHint && (
          <p className={cn("text-center text-xs text-muted-foreground", lang === "ml" && "font-ml")} data-testid="waist-hint">
            {t(pantHint ? W.pantHint : W.waistHint)[0]}
          </p>
        )}
        <BackLink onClick={onBack} w={t(W.back)} />
      </div>
    </div>
  );
}

function GalleryButton({ lang, t, onPhoto, onBad }: { lang: "ml" | "en"; t: (w: readonly [string, string]) => [string, string]; onPhoto: (b: Blob) => void; onBad: () => void }) {
  const input = React.useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        data-testid="gallery-input"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          const b = await shrink(f).catch(() => null);
          if (b) onPhoto(b);
          else onBad();
        }}
      />
      <Big variant="outline" onClick={() => input.current?.click()}>
        <ImageIcon className="size-5" /> <Label w={t(W.gallery)} lang={lang} />
      </Big>
    </>
  );
}

/**
 * The wait. First the photo goes out (a real percentage); then the picture is made (~15 s): a calm line with a moving
 * bar and no percentage — the model gives no progress, so none is invented. The chosen fabric fills the screen: its
 * small picture at once, the large one only after the photo is sent so that the two do not share a slow connection.
 */
function Generating({
  progress,
  onStop,
  lang,
  t,
  fabric,
  variant,
  styleText,
}: {
  progress: Progress;
  onStop: () => void;
  lang: "ml" | "en";
  t: (w: readonly [string, string]) => [string, string];
  fabric: Fabric;
  variant: string | null;
  styleText?: string | null;
}) {
  const making = progress.sent >= 1;
  const [s, setS] = React.useState(0);
  const [offline, setOffline] = React.useState(false);
  const [large, setLarge] = React.useState(false);
  React.useEffect(() => {
    if (!making) return;
    const i = setInterval(() => setS((x) => x + 1), 1000);
    // is the shop still reachable from this phone? (a small fixed file; two misses in a row = no)
    let missed = 0;
    const p = setInterval(() => {
      fetch("/icons/icon-192.png", { method: "HEAD", cache: "no-store", signal: AbortSignal.timeout(7_000) })
        .then(() => (missed = 0))
        .catch(() => missed++)
        .finally(() => setOffline(missed >= 2));
    }, 8_000);
    return () => (clearInterval(i), clearInterval(p));
  }, [making]);
  const note = !making ? (progress.stuck ? W.sendingStuck : W.sendingNote) : offline ? W.offline : s > 35 ? W.longer : W.generatingNote;
  const pct = Math.round(progress.sent * 100);
  const v = variant ? (lang === "ml" ? (VARIANT_ML[variant.toLowerCase()] ?? variant) : variant) : null;
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black text-white" data-testid="generating" role="status" aria-live="polite">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={fabric.thumb} alt="" className="absolute inset-0 size-full object-cover" />
      {making && (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={fabric.photo} alt="" onLoad={() => setLarge(true)} className={cn("absolute inset-0 size-full object-cover transition-opacity duration-500", large ? "opacity-100" : "opacity-0")} />
      )}
      <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/20 to-black/40" />
      <div className="relative mx-auto flex w-full max-w-md flex-1 flex-col justify-between px-5 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.5rem,env(safe-area-inset-bottom))]">
        <p className="font-display text-sm font-semibold tracking-[0.16em] opacity-90">SUXUS HERITAGE TAILOR</p>
        <div className="grid gap-3">
          <div>
            <p className="font-display text-4xl font-semibold tracking-wide" data-testid="generating-code">
              {fabric.code}
            </p>
            <p className="text-lg">{fabric.name}</p>
            <p className="text-sm opacity-80">
              {[styleText ?? v, fabric.colour, fabric.pattern, fabric.rate > 0 ? `₹${fabric.rate}/m` : null].filter(Boolean).join(" · ")}
            </p>
          </div>
          <div className="h-1 overflow-hidden rounded-full bg-white/25">
            {making ? (
              <div className="h-1 w-1/3 rounded-full bg-gold" style={{ animation: "tryon-slide 1.6s ease-in-out infinite" }} />
            ) : (
              <div className="h-1 rounded-full bg-gold transition-[width] duration-300" style={{ width: `${Math.max(3, pct)}%` }} data-testid="sent-bar" />
            )}
          </div>
          <div>
            <p className={cn("text-lg font-medium", lang === "ml" && "font-ml")}>
              {t(making ? W.generating : W.sending)[0]} {!making && <span className="font-sans tabular-nums">{pct}%</span>}
            </p>
            <p className="text-sm opacity-80">
              {t(note)[0]} {making && <span className="tabular-nums opacity-70">· {s} s</span>}
            </p>
            {(offline || (!making && progress.stuck)) && (
              <button type="button" onClick={onStop} className={cn("mt-3 min-h-11 rounded-xl border border-white/50 px-5 text-sm font-medium", lang === "ml" && "font-ml")} data-testid="stop">
                {t(W.stop)[0]}
              </button>
            )}
          </div>
        </div>
      </div>
      <style>{`@keyframes tryon-slide { 0% { transform: translateX(-100%) } 100% { transform: translateX(300%) } }`}</style>
    </div>
  );
}

/**
 * "Show on the shop TV?" — OFF until the customer presses it. Only then may their image reach /tryon/display; "Remove
 * from TV" takes it off again at once.
 */
function TvChoice({ lang, t, image }: { lang: "ml" | "en"; t: (w: readonly [string, string]) => [string, string]; image: string }) {
  const [on, setOn] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const set = async (show: boolean) => {
    setBusy(true);
    setFailed(false);
    try {
      const r = await fetch("/api/tryon/display", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ image, show }), signal: AbortSignal.timeout(15_000) });
      const j = await r.json().catch(() => ({ ok: false }));
      if (j.ok) setOn(show);
      else setFailed(true);
    } catch {
      setFailed(true);
    }
    setBusy(false);
  };
  return (
    <div className={cn("rounded-2xl border p-3", on ? "border-primary bg-primary/5" : "bg-card")} data-testid="tv-choice" data-on={on}>
      {on ? (
        <div className="flex items-center justify-between gap-3">
          <p className="flex items-center gap-2">
            <Tv className="size-5 shrink-0 text-primary" />
            <span>
              <span className={cn("block font-semibold", lang === "ml" && "font-ml")}>{t(W.tvOn)[0]}</span>
              <span className="empty:hidden block text-xs text-muted-foreground">{t(W.tvOn)[1]}</span>
            </span>
          </p>
          <button type="button" onClick={() => void set(false)} disabled={busy} className="min-h-11 shrink-0 rounded-xl border bg-card px-3 text-sm font-medium" data-testid="tv-remove">
            {busy ? <Loader2 className="size-4 animate-spin" /> : <span className={cn(lang === "ml" && "font-ml")}>{t(W.tvRemove)[0]}</span>}
          </button>
        </div>
      ) : (
        <button type="button" onClick={() => void set(true)} disabled={busy} className="flex w-full items-center gap-3 text-left" data-testid="tv-show">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl border bg-muted">{busy ? <Loader2 className="size-5 animate-spin" /> : <Tv className="size-5" />}</span>
          <span className="min-w-0 flex-1">
            <span className={cn("block font-semibold", lang === "ml" && "font-ml")}>{t(W.tvShow)[0]}</span>
            <span className="block text-xs text-muted-foreground">
              {both([t(W.tvShow)[1], t(W.tvShowNote)[0]])}
            </span>
          </span>
          <span className="h-7 w-12 shrink-0 rounded-full bg-muted p-0.5" aria-hidden>
            <span className="block size-6 rounded-full bg-card shadow" />
          </span>
        </button>
      )}
      {failed && <p className="mt-1 text-xs text-destructive">{both(t(ERR.generic))}</p>}
    </div>
  );
}

/** "I want this": name + phone → an enquiry the shop sees in Try-on enquiries (with this fabric, variant and image). */
function WantForm({ lang, t, fabric, image }: { lang: "ml" | "en"; t: (w: readonly [string, string]) => [string, string]; fabric: Fabric; image: string }) {
  const [name, setName] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [state, setState] = React.useState<"form" | "sending" | "done">("form");
  const [err, setErr] = React.useState<readonly [string, string] | null>(null);
  const send = async () => {
    setErr(null);
    if (name.trim().length < 2) return setErr(W.badName);
    const digits = phone.replace(/\D/g, "");
    if (!(digits.length === 10 || (digits.length === 12 && digits.startsWith("91")) || phone.trim().startsWith("+"))) return setErr(W.badPhone);
    setState("sending");
    try {
      const r = await fetch("/api/tryon/enquiry", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, phone, image }), signal: AbortSignal.timeout(20_000) });
      const j = await r.json().catch(() => ({ ok: false, error: "generic" }));
      if (j.ok) return setState("done");
      setState("form");
      setErr(j.error === "phone" ? W.badPhone : j.error === "name" ? W.badName : (ERR[j.error] ?? ERR.generic));
    } catch {
      setState("form");
      setErr(ERR.network);
    }
  };
  if (state === "done")
    return (
      <div className="rounded-2xl border-2 border-gold bg-gold/15 p-4 text-center" data-testid="want-done">
        <p className={cn("text-lg font-semibold", lang === "ml" && "font-ml")}>{t(W.thanks)[0]}</p>
        <p className="empty:hidden text-xs text-muted-foreground">{t(W.thanks)[1]}</p>
        <p className="mt-3 font-display text-3xl font-semibold">{fabric.code}</p>
        <p className="text-sm">{fabric.name}</p>
        <p className={cn("mt-2 font-semibold", lang === "ml" && "font-ml")}>{t(W.wantNote)[0]}</p>
        <p className="empty:hidden text-xs text-muted-foreground">{t(W.wantNote)[1]}</p>
      </div>
    );
  return (
    <div className="grid gap-2 rounded-2xl border-2 border-gold bg-gold/10 p-4" data-testid="want-form">
      <p className={cn("font-semibold", lang === "ml" && "font-ml")}>{t(W.wantAsk)[0]}</p>
      <p className="empty:hidden -mt-1 text-xs text-muted-foreground">{t(W.wantAsk)[1]}</p>
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder={both(t(W.name))} autoComplete="name" aria-label="Name" className="h-12 rounded-xl border bg-card px-3 text-base" />
      <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder={both(t(W.phone))} inputMode="tel" autoComplete="tel" aria-label="Phone" className="h-12 rounded-xl border bg-card px-3 text-base tabular-nums" />
      {err && (
        <p className="text-sm text-destructive" data-testid="want-error">
          <span className={cn(lang === "ml" && "font-ml")}>{both(t(err))}</span>
        </p>
      )}
      <Big variant="gold" onClick={() => void send()} disabled={state === "sending"} testid="want-send">
        {state === "sending" ? <Loader2 className="size-5 animate-spin" /> : <Check className="size-5" />} <Label w={t(W.send)} lang={lang} />
      </Big>
    </div>
  );
}

/* ───────────────────────── Pieces ───────────────────────── */

/**
 * "ഇതിന് ചേരുന്ന പാൻറ്റ്": trouser fabrics from our stock for this shirt fabric. Colour rules on the server — no AI
 * call, no cost, never a try-on image of the trouser. Hidden when switched off in Settings or when it fails.
 */
function Combos({
  fabricId,
  sleeve,
  lang,
  closeWord,
  onTry,
  tryWord,
}: {
  fabricId: number;
  sleeve: string | null;
  lang: "ml" | "en";
  closeWord: string;
  /** style screen: put this pant into the same one picture; false when that cloth can't be tried (no photo / stock) */
  onTry?: (fabricId: number) => boolean;
  tryWord?: [string, string];
}) {
  const half = /half/i.test(sleeve ?? "");
  const [data, setData] = React.useState<{ key: string; items: ComboCard[]; short: boolean } | null>(null);
  const [picked, setPicked] = React.useState<number | null>(null);
  const [open, setOpen] = React.useState<ComboCard | null>(null);
  const key = `${fabricId}:${half ? "half" : "full"}`;
  React.useEffect(() => {
    let live = true;
    fetch(`/api/tryon/combos?fabricId=${fabricId}&sleeve=${half ? "half" : "full"}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((j) => live && setData(j.ok && j.on ? { key, items: j.items, short: j.short } : null))
      .catch(() => live && setData(null));
    return () => {
      live = false;
    };
  }, [fabricId, half, key]);
  if (!data || data.key !== key) return null;
  return (
    <>
      <ComboRow items={data.items} short={data.short} lang={lang} selected={picked} onPick={(c) => (setPicked(c.id), setOpen(c))} />
      {open && (
        <ComboDetail
          c={open}
          lang={lang}
          onClose={() => setOpen(null)}
          closeWord={closeWord}
          action={
            onTry && tryWord
              ? {
                  label: lang === "ml" ? tryWord[0] : tryWord[1],
                  run: () => {
                    if (onTry(open.id)) setOpen(null);
                  },
                }
              : undefined
          }
        />
      )}
    </>
  );
}

/** Website visitor: name + phone once before the free try-on (kept on this phone for next time). */
function ContactStep({ lang, t, onBack, onDone }: { lang: "ml" | "en"; t: (w: readonly [string, string]) => [string, string]; onBack: () => void; onDone: (c: { name: string; phone: string }) => void }) {
  const saved = (() => {
    try {
      return JSON.parse(localStorage.getItem("suxus_tryon_contact") ?? "null") as { name: string; phone: string } | null;
    } catch {
      return null;
    }
  })();
  const [name, setName] = React.useState(saved?.name ?? "");
  const [phone, setPhone] = React.useState(saved?.phone ?? "");
  const [bad, setBad] = React.useState(false);
  const ml = lang === "ml";
  return (
    <form
      className="flex flex-1 flex-col justify-center gap-4"
      data-testid="contact-step"
      onSubmit={(e) => {
        e.preventDefault();
        const digits = phone.replace(/\D/g, "").replace(/^(91|0)(?=\d{10}$)/, "");
        if (name.trim().length < 2 || !/^[6-9]\d{9}$/.test(digits)) return setBad(true);
        const c = { name: name.trim(), phone: digits };
        try {
          localStorage.setItem("suxus_tryon_contact", JSON.stringify(c));
        } catch {
          /* private window */
        }
        onDone(c);
      }}
    >
      <Title w={t(W.contactTitle)} lang={lang} />
      <p className={cn("text-sm leading-relaxed text-muted-foreground", ml && "font-ml")}>{t(W.contactWhy)[0]}</p>
      <label className="grid gap-1">
        <span className={cn("text-sm font-medium", ml && "font-ml")}>{both(t(W.contactName))}</span>
        <input value={name} onChange={(e) => (setName(e.target.value), setBad(false))} autoComplete="name" maxLength={80} className="h-12 rounded-xl border bg-card px-3 text-lg" data-testid="contact-name" />
      </label>
      <label className="grid gap-1">
        <span className={cn("text-sm font-medium", ml && "font-ml")}>{both(t(W.contactPhone))}</span>
        <input
          value={phone}
          onChange={(e) => (setPhone(e.target.value), setBad(false))}
          inputMode="tel"
          autoComplete="tel"
          placeholder="98xxxxxxxx"
          maxLength={16}
          className="h-12 rounded-xl border bg-card px-3 text-lg tracking-wider"
          data-testid="contact-phone"
        />
      </label>
      {bad && (
        <p className={cn("text-sm text-destructive", ml && "font-ml")} data-testid="contact-bad">
          {t(W.contactBad)[0]}
        </p>
      )}
      <button type="submit" className="flex min-h-14 items-center justify-center gap-2 rounded-2xl bg-primary px-4 text-primary-foreground" data-testid="contact-go">
        <Sparkles className="size-5" /> <Label w={t(W.contactGo)} lang={lang} />
      </button>
      <BackLink onClick={onBack} w={t(W.back)} />
    </form>
  );
}

/** Website lock: WhatsApp the shop for a code, then type it here (6 digits). */
function WebCode({ lang, whatsapp, onCode }: { lang: "ml" | "en"; whatsapp: string | null; onCode: (code: string) => Promise<{ codeOk: boolean }> }) {
  const [v, setV] = React.useState("");
  const [busy, setBusy] = React.useState(false);
  const [bad, setBad] = React.useState(false);
  const ml = lang === "ml";
  const text = `SUXUS Heritage Tailor — ${ml ? "ട്രൈ-ഓൺ കോഡ് വേണം / " : ""}I would like a try-on code.`;
  return (
    <div className="grid gap-3 rounded-2xl border bg-card p-4 text-left" data-testid="web-code">
      {whatsapp && (
        <a
          href={`https://wa.me/${whatsapp}?text=${encodeURIComponent(text)}`}
          target="_blank"
          rel="noopener"
          className="flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#1f8f4e] px-4 font-semibold text-white"
          data-testid="wa-code"
        >
          <span className={cn(ml && "font-ml")}>{ml ? "WhatsApp-ൽ കോഡ് ചോദിക്കൂ" : "Ask for a code on WhatsApp"}</span>
        </a>
      )}
      <form
        className="grid gap-2"
        onSubmit={async (e) => {
          e.preventDefault();
          const c = v.replace(/\D/g, "");
          if (c.length !== 6) return setBad(true);
          setBusy(true);
          const r = await onCode(c);
          setBusy(false);
          setBad(!r.codeOk);
        }}
      >
        <label className={cn("text-sm font-medium", ml && "font-ml")} htmlFor="tryon-code">
          {ml ? "കോഡ് ഉണ്ടോ? · Have a code?" : "Have a code?"}
        </label>
        <div className="flex gap-2">
          <input
            id="tryon-code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            value={v}
            onChange={(e) => (setV(e.target.value), setBad(false))}
            placeholder="123456"
            className="h-12 min-w-0 flex-1 rounded-xl border bg-background px-3 text-center font-mono text-xl tracking-[0.3em]"
            data-testid="code-input"
          />
          <button type="submit" disabled={busy} className="h-12 shrink-0 rounded-xl bg-primary px-4 font-semibold text-primary-foreground" data-testid="code-use">
            {busy ? "…" : ml ? "ശരി" : "Use"}
          </button>
        </div>
        {bad && (
          <p className={cn("text-sm text-destructive", ml && "font-ml")} data-testid="code-bad">
            {ml ? "ഈ കോഡ് ശരിയല്ല, അല്ലെങ്കിൽ തീർന്നു. · This code is not valid or is used up." : "This code is not valid or is used up."}
          </p>
        )}
      </form>
    </div>
  );
}

/** A cloth in one line (shirt + pant screen): swatch, which garment, code — tap to change. */
function MiniFabric({ f, label, onClick }: { f: Fabric; label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-11 items-center gap-2 rounded-xl border bg-card px-2 text-left" aria-label={`Change ${label} fabric`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={f.thumb} alt="" className="size-8 shrink-0 rounded-md object-cover" />
      <span className="min-w-0 truncate text-sm">
        <span className="font-ml text-xs text-muted-foreground">{label}</span> <b>{f.code}</b> <span className="text-muted-foreground">{f.name}</span>
      </span>
    </button>
  );
}

/** One single-select row of chips . */
function ChipRow<T extends string>({ title, lang, items, value, onChange, testid, compact = false }: { title: [string, string]; lang: "ml" | "en"; items: { v: T; ml: string; en: string }[]; value: T; onChange: (v: T) => void; testid: string; compact?: boolean }) {
  return (
    <div className={cn("grid", compact ? "gap-0.5" : "gap-1")} data-testid={testid}>
      <p className="text-xs text-muted-foreground">
        <span className={cn(lang === "ml" && "font-ml font-medium text-foreground")}>{lang === "ml" ? title[0] : title[1]}</span>
        {lang === "ml" && <> · {title[1]}</>}
      </p>
      <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label={title[1]}>
        {items.map((x) => (
          <button
            key={x.v}
            type="button"
            role="radio"
            aria-checked={value === x.v}
            onClick={() => onChange(x.v)}
            data-value={x.v}
            className={cn(compact ? "min-h-9" : "min-h-10", "rounded-full border-2 px-3.5 text-sm leading-tight", value === x.v ? "border-primary bg-primary text-primary-foreground" : "bg-card")}
          >
            <span className={cn(lang === "ml" && "font-ml font-medium")}>{lang === "ml" ? x.ml : x.en}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function Title({ w, lang, big }: { w: [string, string]; lang: "ml" | "en"; big?: boolean }) {
  return (
    <div>
      <h1 className={cn("leading-tight font-semibold", big ? "text-2xl" : "text-xl", lang === "ml" ? "font-ml" : "font-display")}>{w[0]}</h1>
      <p className="empty:hidden text-sm text-muted-foreground">{w[1]}</p>
    </div>
  );
}
function Label({ w, lang, small }: { w: [string, string]; lang: "ml" | "en"; small?: boolean }) {
  return (
    <span className="flex flex-col items-center leading-tight">
      <span className={cn(small ? "text-sm" : "text-base", "font-semibold", lang === "ml" && "font-ml")}>{w[0]}</span>
      <span className="empty:hidden text-[11px] font-normal opacity-75">{w[1]}</span>
    </span>
  );
}
function Big({ children, onClick, variant = "primary", disabled, testid }: { children: React.ReactNode; onClick: () => void; variant?: "primary" | "outline" | "gold"; disabled?: boolean; testid?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      data-testid={testid}
      className={cn(
        "flex min-h-14 w-full items-center justify-center gap-2 rounded-[var(--radius)] px-4 py-2 shadow-xs transition-all active:scale-[.98] disabled:opacity-50",
        variant === "primary" && "bg-primary text-primary-foreground",
        variant === "gold" && "bg-gold text-gold-foreground",
        variant === "outline" && "border bg-card",
      )}
    >
      {children}
    </button>
  );
}
function BackLink({ onClick, w }: { onClick: () => void; w: [string, string] }) {
  return (
    <button type="button" onClick={onClick} className="mx-auto mt-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground">
      <ArrowLeft className="size-4" /> {both(w)}
    </button>
  );
}
function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className={cn("h-9 shrink-0 rounded-full border px-3 text-sm whitespace-nowrap", on ? "border-primary bg-primary text-primary-foreground" : "bg-card")}>
      {children}
    </button>
  );
}
function FabricChip({ f, variant, lang }: { f: Fabric; variant: string | null; lang: "ml" | "en" }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-card p-2">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={f.thumb} alt="" className="size-12 rounded-lg object-cover" />
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{f.name}</p>
        <p className="text-xs text-muted-foreground">
          {f.code}
          {variant ? ` · ${lang === "ml" ? (VARIANT_ML[variant.toLowerCase()] ?? variant) : variant}` : ""}
          {f.rate > 0 ? ` · ₹${f.rate}/m` : ""}
        </p>
      </div>
    </div>
  );
}
function SleeveIcon({ half }: { half: boolean }) {
  return (
    <svg viewBox="0 0 100 80" className="h-16 w-20 text-primary" aria-hidden>
      <path
        d={half ? "M35 8 L50 16 L65 8 L82 16 L92 34 L80 40 L74 32 L74 74 L26 74 L26 32 L20 40 L8 34 L18 16 Z" : "M35 8 L50 16 L65 8 L80 14 L96 64 L86 68 L74 34 L74 74 L26 74 L26 34 L14 68 L4 64 L20 14 Z"}
        fill="none"
        stroke="currentColor"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
    </svg>
  );
}
function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5 text-[#25D366]" aria-hidden>
      <path
        fill="currentColor"
        d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2Zm0 18.2c-1.6 0-3.1-.4-4.4-1.2l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 1 1 12 20.2Zm4.5-6.1c-.2-.1-1.5-.7-1.7-.8-.2-.1-.4-.1-.6.1l-.8 1c-.1.2-.3.2-.5.1a6.7 6.7 0 0 1-3.3-2.9c-.3-.4.2-.4.7-1.3.1-.2 0-.3 0-.4l-.8-1.8c-.2-.5-.4-.4-.6-.4h-.5a1 1 0 0 0-.7.3 3 3 0 0 0-.9 2.2c0 1.3.9 2.5 1 2.7.1.2 1.8 2.8 4.5 3.9 1.7.7 2.3.8 3.1.6.5-.1 1.5-.6 1.7-1.2.2-.6.2-1.1.1-1.2l-.5-.2Z"
      />
    </svg>
  );
}

/* ───────────────────────── Image helpers ───────────────────────── */

/**
 * A gallery photo: upright, at most 1280 px, JPEG (keeps uploads small on a slow network). Decoded through an <img>,
 * which every current browser (iPhone Safari included) draws with the photo's rotation flag applied — createImageBitmap
 * on Safari can ignore it and give a sideways picture. The JPEG written out has no rotation flag left to misread.
 */
async function shrink(file: File): Promise<Blob> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => {
      const i = new Image();
      i.decoding = "async";
      i.style.imageOrientation = "from-image";
      i.onload = () => res(i);
      i.onerror = () => rej(new Error("decode"));
      i.src = url;
    });
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    if (!w || !h) throw new Error("decode");
    const scale = Math.min(1, 1280 / Math.max(w, h));
    const c = document.createElement("canvas");
    c.width = Math.round(w * scale);
    c.height = Math.round(h * scale);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("encode"))), "image/jpeg", 0.9));
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function imageFile(url: string, code: string) {
  const r = await fetch(url);
  const b = await r.blob();
  return new File([b], `SUXUS-tryon-${code}.jpg`, { type: "image/jpeg" });
}
async function saveImage(url: string, code: string) {
  const f = await imageFile(url, code);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(f);
  a.download = f.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
/** The image itself goes with the share (no link to it exists — nobody else can open it). */
async function shareImage(url: string, fabric: Fabric, phone: string, style: TryonStyle | null, pant: Fabric | null, lang: "ml" | "en") {
  const text = `SUXUS Heritage Tailor — ${fabric.name} (${fabric.code})${pant ? ` + ${lang === "ml" ? "പാന്റ്" : "Pant"} ${pant.name} (${pant.code})` : ""}${style ? ` · ${styleSummary(style, lang)}` : ""}. ${phone.split("|")[0].replace(/\s/g, "")}`;
  const f = await imageFile(url, fabric.code).catch(() => null);
  if (f && navigator.canShare?.({ files: [f] })) {
    try {
      await navigator.share({ files: [f], text });
      return;
    } catch {
      /* cancelled */
      return;
    }
  }
  // No file sharing (desktop / older phone): save the picture, then open WhatsApp with the text
  if (f) await saveImage(url, fabric.code);
  window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, "_blank");
}

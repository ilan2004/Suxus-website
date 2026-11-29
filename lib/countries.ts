/* Countries for the order form: dialing code, how a local mobile number looks, and the postal code (if any).
   The ERP checks the same rules (erp/src/lib/countries.ts) — change both together. */

export type Country = {
  iso: string;
  name: string;
  flag: string;
  dial: string;
  /** local number without the leading 0 / country code */
  phone: RegExp;
  phoneHint: string;
  /** postal code: required pattern, optional pattern, or none (null = the country has no postal codes in use) */
  postal: { re: RegExp; required: boolean; hint: string; label: string } | null;
};

export const COUNTRIES: Country[] = [
  { iso: "IN", name: "India", flag: "🇮🇳", dial: "91", phone: /^[6-9]\d{9}$/, phoneHint: "98xxxxxxxx (10 digits)", postal: { re: /^[1-9]\d{5}$/, required: true, hint: "6 digits, e.g. 673635", label: "PIN code" } },
  { iso: "SA", name: "Saudi Arabia", flag: "🇸🇦", dial: "966", phone: /^5\d{8}$/, phoneHint: "5xxxxxxxx (9 digits)", postal: { re: /^\d{5}(-?\d{4})?$/, required: false, hint: "5 digits, e.g. 12271", label: "Postal code" } },
  { iso: "AE", name: "UAE", flag: "🇦🇪", dial: "971", phone: /^5\d{8}$/, phoneHint: "5xxxxxxxx (9 digits)", postal: null },
  { iso: "QA", name: "Qatar", flag: "🇶🇦", dial: "974", phone: /^[3-7]\d{7}$/, phoneHint: "8 digits", postal: null },
  { iso: "BH", name: "Bahrain", flag: "🇧🇭", dial: "973", phone: /^[3-9]\d{7}$/, phoneHint: "8 digits", postal: { re: /^\d{3,4}$/, required: false, hint: "3–4 digits (block), e.g. 317", label: "Postal / block" } },
  { iso: "KW", name: "Kuwait", flag: "🇰🇼", dial: "965", phone: /^[4-9]\d{7}$/, phoneHint: "8 digits", postal: { re: /^\d{5}$/, required: false, hint: "5 digits", label: "Postal code" } },
  { iso: "OM", name: "Oman", flag: "🇴🇲", dial: "968", phone: /^[79]\d{7}$/, phoneHint: "8 digits", postal: { re: /^\d{3}$/, required: false, hint: "3 digits", label: "Postal code" } },
  { iso: "MY", name: "Malaysia", flag: "🇲🇾", dial: "60", phone: /^1\d{8,9}$/, phoneHint: "1xxxxxxxx", postal: { re: /^\d{5}$/, required: false, hint: "5 digits", label: "Postcode" } },
  { iso: "SG", name: "Singapore", flag: "🇸🇬", dial: "65", phone: /^[89]\d{7}$/, phoneHint: "8 digits", postal: { re: /^\d{6}$/, required: false, hint: "6 digits", label: "Postal code" } },
  { iso: "GB", name: "United Kingdom", flag: "🇬🇧", dial: "44", phone: /^7\d{9}$/, phoneHint: "7xxxxxxxxx", postal: { re: /^[A-Za-z0-9 ]{5,8}$/, required: false, hint: "e.g. SW1A 1AA", label: "Postcode" } },
  { iso: "US", name: "USA / Canada", flag: "🇺🇸", dial: "1", phone: /^[2-9]\d{9}$/, phoneHint: "10 digits", postal: { re: /^[A-Za-z0-9 -]{5,10}$/, required: false, hint: "ZIP / postal code", label: "ZIP / postal code" } },
  { iso: "AU", name: "Australia", flag: "🇦🇺", dial: "61", phone: /^4\d{8}$/, phoneHint: "4xxxxxxxx", postal: { re: /^\d{4}$/, required: false, hint: "4 digits", label: "Postcode" } },
];
/** Any other country: the customer types the dialing code; the number is checked only for a sensible length. */
export const OTHER: Country = { iso: "XX", name: "Other country", flag: "🌐", dial: "", phone: /^\d{6,12}$/, phoneHint: "your number", postal: { re: /^[A-Za-z0-9 -]{2,10}$/, required: false, hint: "if your country uses one", label: "Postal code" } };

export const countryOf = (iso: string) => COUNTRIES.find((c) => c.iso === iso) ?? OTHER;

/** Digits only, without a leading 0 or the country code typed again. */
export function localDigits(raw: string, dial: string) {
  let d = raw.replace(/\D/g, "");
  if (dial && d.startsWith("00" + dial)) d = d.slice(2 + dial.length);
  else if (dial && d.startsWith(dial) && d.length > 10) d = d.slice(dial.length);
  return d.replace(/^0+/, "");
}

/** +<code><number> (E.164) when the number fits the country, else null. */
export function e164(c: Country, raw: string, otherDial = "") {
  const dial = c.iso === "XX" ? otherDial.replace(/\D/g, "") : c.dial;
  if (!/^\d{1,4}$/.test(dial)) return null;
  const n = localDigits(raw, dial);
  if (!c.phone.test(n)) return null;
  const full = `+${dial}${n}`;
  return /^\+[1-9]\d{7,14}$/.test(full) ? full : null;
}

export function postalOk(c: Country, raw: string) {
  const v = raw.trim();
  if (!c.postal) return true;
  if (!v) return !c.postal.required;
  return c.postal.re.test(v);
}

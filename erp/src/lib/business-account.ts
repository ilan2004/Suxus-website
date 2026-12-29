/**
 * Whose entry a sale / order / payment / wage / cash row is. Only SUXUS entries count in SUXUS income, expenses,
 * dues, profit and cash; Krishnankutty (the old business) and Sample are shown on the "Before opening" page.
 * Payments and automatic cash-book rows follow their entry (database triggers, migration 0048).
 */
export const SUXUS = "suxus";
export const BUSINESS_ACCOUNTS = [
  { key: "suxus", label: "SUXUS", ml: "സക്സസ്" },
  { key: "krishnankutty", label: "Krishnankutty (old business)", ml: "കൃഷ്ണൻകുട്ടി" },
  { key: "sample", label: "Sample", ml: "സാമ്പിൾ" },
] as const;
export type BusinessAccount = (typeof BUSINESS_ACCOUNTS)[number]["key"];
export const isBusinessAccount = (v: unknown): v is BusinessAccount => BUSINESS_ACCOUNTS.some((a) => a.key === v);
/** The partner whose own business an account is — the name in Settings → Partners. */
export const accountPartner = (k: string): string | null => (k === "krishnankutty" ? "Krishnankutty" : null);
export const accountLabel = (k: string) => BUSINESS_ACCOUNTS.find((a) => a.key === k)?.label ?? k;

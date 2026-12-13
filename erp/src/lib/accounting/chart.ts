/**
 * Chart of accounts — the books behind Profit & Loss, Balance Sheet, Trial Balance and the Ledger.
 *
 * System accounts live here in code (their codes are what the automatic journal posts to). Accounts the owner adds
 * are stored in the `accounts` table. Partner capital and drawings accounts are made from Settings → Partners.
 * Pure data: safe to import from client components.
 */

export type AccountKind = "asset" | "liability" | "equity" | "income" | "expense";
/**
 * Where the account appears in the reports.
 *  asset: fixed | current · liability: current · equity: capital
 *  income: sales (Trading account) | other (Profit & Loss) · expense: direct (Trading account) | indirect (Profit & Loss)
 */
export type AccountGroup = "fixed" | "current" | "capital" | "sales" | "other" | "direct" | "indirect";

export type Account = { code: string; name: string; ml?: string; kind: AccountKind; group: AccountGroup; system: boolean; active?: boolean };

export const KIND_LABEL: Record<AccountKind, string> = { asset: "Asset", liability: "Liability", equity: "Capital", income: "Income", expense: "Expense" };
export const GROUP_LABEL: Record<AccountGroup, string> = {
  fixed: "Fixed assets",
  current: "Current",
  capital: "Capital",
  sales: "Sales (trading)",
  other: "Other income",
  direct: "Direct expense (trading)",
  indirect: "Indirect expense",
};
export const GROUPS_FOR: Record<AccountKind, AccountGroup[]> = {
  asset: ["fixed", "current"],
  liability: ["current"],
  equity: ["capital"],
  income: ["sales", "other"],
  expense: ["direct", "indirect"],
};

/** Debit-side accounts grow with a debit; the rest grow with a credit. */
export const debitNormal = (k: AccountKind) => k === "asset" || k === "expense";

export const A = {
  cash: "1000",
  bank: "1010",
  debtorsCustomers: "1100",
  debtorsInstitutions: "1110",
  stock: "1200", // closing stock of fabric — worked out from Fabric Stock, never posted
  otherStock: "1210",
  inputGst: "1300",
  supplierAdvances: "1310",
  deposits: "1320",
  furniture: "1510",
  machinery: "1520",
  computer: "1530",
  otherFixed: "1590",
  depreciationReserve: "1599",
  creditors: "2000",
  wagesPayable: "2100",
  incentivePayable: "2110",
  outputGst: "2200",
  suspense: "2900",
  openingBalances: "3900",
  profitLoss: "3990", // worked out (profit to date), never posted
  fabricSales: "4000",
  stitching: "4100",
  alteration: "4200",
  bulk: "4300",
  corporate: "4310",
  otherIncome: "4900",
  purchases: "5000",
  partnerStock: "5010",
  wages: "5100",
  embroidery: "5110",
  discount: "5900",
  salary: "6000",
  incentive: "6010",
  rent: "6100",
  electricity: "6110",
  transport: "6120",
  marketing: "6130",
  bankCharges: "6140",
  preOpening: "6200",
  depreciation: "6300",
  otherExpense: "6900",
} as const;

const sys = (code: string, name: string, kind: AccountKind, group: AccountGroup, ml?: string): Account => ({ code, name, kind, group, ml, system: true });

export const SYSTEM_ACCOUNTS: Account[] = [
  sys(A.cash, "Cash in hand", "asset", "current", "കയ്യിലുള്ള പണം"),
  sys(A.bank, "Bank / UPI", "asset", "current", "ബാങ്ക്"),
  sys(A.debtorsCustomers, "Debtors — customers", "asset", "current", "കസ്റ്റമർ ബാക്കി"),
  sys(A.debtorsInstitutions, "Debtors — institutions & companies", "asset", "current", "സ്ഥാപനങ്ങളിൽ നിന്ന് കിട്ടാനുള്ളത്"),
  sys(A.stock, "Closing stock — fabric", "asset", "current", "തുണി സ്റ്റോക്ക്"),
  sys(A.otherStock, "Other stock & goods brought in", "asset", "current"),
  sys(A.inputGst, "GST input (on purchases)", "asset", "current"),
  sys(A.supplierAdvances, "Advances to suppliers", "asset", "current"),
  sys(A.deposits, "Deposits (rent / security)", "asset", "current", "ഡെപ്പോസിറ്റ്"),
  sys(A.furniture, "Furniture, fittings & interiors", "asset", "fixed", "ഫർണിച്ചർ, ഇന്റീരിയർ"),
  sys(A.machinery, "Machinery & equipment", "asset", "fixed", "മെഷീനുകൾ"),
  sys(A.computer, "Computer, software & catalogues", "asset", "fixed"),
  sys(A.otherFixed, "Other fixed assets", "asset", "fixed"),
  sys(A.depreciationReserve, "Less: depreciation to date", "asset", "fixed", "തേയ്മാനം"),
  sys(A.creditors, "Creditors — suppliers", "liability", "current", "സപ്ലയർക്ക് കൊടുക്കാനുള്ളത്"),
  sys(A.wagesPayable, "Wages payable — tailors", "liability", "current", "കൂലി ബാക്കി"),
  sys(A.incentivePayable, "Incentive payable — staff", "liability", "current"),
  sys(A.outputGst, "GST payable (on bills)", "liability", "current"),
  sys(A.suspense, "Suspense — to check", "liability", "current"),
  sys(A.openingBalances, "Opening balances", "equity", "capital"),
  sys(A.profitLoss, "Profit & loss account", "equity", "capital", "ലാഭം / നഷ്ടം"),
  sys(A.fabricSales, "Fabric sales", "income", "sales", "തുണി വിൽപ്പന"),
  sys(A.stitching, "Stitching income", "income", "sales", "തയ്യൽ വരവ്"),
  sys(A.alteration, "Alteration income", "income", "sales", "ആൾട്ടറേഷൻ"),
  sys(A.bulk, "Bulk / institution orders", "income", "sales", "ബൾക്ക് ഓർഡർ"),
  sys(A.corporate, "Corporate orders", "income", "sales", "കോർപ്പറേറ്റ് ഓർഡർ"),
  sys(A.otherIncome, "Other income", "income", "other", "മറ്റ് വരവ്"),
  sys(A.purchases, "Purchases", "expense", "direct", "വാങ്ങൽ"),
  sys(A.partnerStock, "Stock brought in by partners", "expense", "direct"),
  sys(A.wages, "Tailor wages", "expense", "direct", "തയ്യൽ കൂലി"),
  sys(A.embroidery, "Embroidery", "expense", "direct"),
  sys(A.discount, "Discount allowed", "expense", "indirect", "കിഴിവ്"),
  sys(A.salary, "Staff salary", "expense", "indirect", "ശമ്പളം"),
  sys(A.incentive, "Incentive", "expense", "indirect", "ഇൻസെന്റീവ്"),
  sys(A.rent, "Rent", "expense", "indirect", "വാടക"),
  sys(A.electricity, "Electricity", "expense", "indirect", "കറന്റ്"),
  sys(A.transport, "Transport", "expense", "indirect"),
  sys(A.marketing, "Printing & marketing", "expense", "indirect"),
  sys(A.bankCharges, "Bank charges", "expense", "indirect", "ബാങ്ക് ചാർജ്"),
  sys(A.preOpening, "Pre-opening & setup expenses", "expense", "indirect"),
  sys(A.depreciation, "Depreciation", "expense", "indirect", "തേയ്മാനം"),
  sys(A.otherExpense, "Other expenses", "expense", "indirect", "മറ്റ് ചെലവുകൾ"),
];

/** Accounts that are worked out, not posted to — not offered in a journal entry. */
export const COMPUTED = new Set<string>([A.stock, A.profitLoss]);

/* Partner accounts — one capital and one drawings account per partner (Settings → Partners). */
export const capitalCode = (partner: string) => `CAP:${partner}`;
export const drawingsCode = (partner: string) => `DRW:${partner}`;
export function partnerAccounts(partner: string): Account[] {
  return [
    { code: capitalCode(partner), name: `Capital — ${partner}`, kind: "equity", group: "capital", system: true, ml: "മൂലധനം" },
    { code: drawingsCode(partner), name: `Drawings — ${partner}`, kind: "equity", group: "capital", system: true, ml: "പിൻവലിക്കൽ" },
  ];
}
export const partnerOfCode = (code: string) => (code.startsWith("CAP:") || code.startsWith("DRW:") ? code.slice(4) : null);

/* ───────────── Which account a cash-book category, setup category or asset type goes to ───────────── */

export type AccountMap = { cash: Record<string, string>; setup: Record<string, string>; asset: Record<string, string> };
export const EMPTY_MAP: AccountMap = { cash: {}, setup: {}, asset: {} };

/** Cash-book categories that are money coming in (the Cash Book's own list). */
export const INCOME_CATEGORIES = ["Fabric Sale", "Stitching Income", "Alteration Income", "Bulk Order Income", "Advance Received"];
/** Go to the partner's capital / drawings account — not mapped. */
export const PARTNER_CATEGORIES = ["Capital Introduced", "Owner Withdrawal"];
export const cashDirection = (category: string): "in" | "out" => (INCOME_CATEGORIES.includes(category) ? "in" : "out");

/** Manual cash-book entries (rent, electricity …). Capital Introduced / Owner Withdrawal go to the partner's account. */
export function defaultCashAccount(category: string, direction: "in" | "out"): string {
  const c = category.toLowerCase();
  if (direction === "in") {
    if (c.includes("fabric")) return A.fabricSales;
    if (c.includes("alteration")) return A.alteration;
    if (c.includes("bulk")) return A.bulk;
    if (c.includes("stitch") || c.includes("advance")) return A.stitching;
    return A.otherIncome;
  }
  if (c.includes("fabric") || c.includes("purchase")) return A.purchases;
  if (c.includes("tailor") || c.includes("wage")) return A.wages;
  if (c.includes("salary")) return A.salary;
  if (c.includes("incentive")) return A.incentive;
  if (c.includes("setup") || c.includes("renovation")) return A.furniture;
  if (c.includes("rent")) return A.rent;
  if (c.includes("electric")) return A.electricity;
  if (c.includes("transport")) return A.transport;
  if (c.includes("embroider")) return A.embroidery;
  if (c.includes("print") || c.includes("market")) return A.marketing;
  return A.otherExpense;
}

/** Setup expenses: renovation, furniture and machines are assets the shop keeps; the rest is a pre-opening expense. */
export function defaultSetupAccount(category: string): string {
  const c = category.toLowerCase();
  if (c.includes("deposit") || c.includes("rent advance")) return A.deposits;
  if (c.includes("advance")) return A.supplierAdvances;
  if (c.includes("machin") || c.includes("equipment")) return A.machinery;
  if (c.includes("computer") || c.includes("software") || c.includes("catalogue")) return A.computer;
  if (c.includes("renovation") || c.includes("furniture") || c.includes("sign")) return A.furniture;
  if (c.includes("embroider")) return A.embroidery;
  return A.preOpening;
}

/** Opening stock & assets brought in by partners (Business → Opening Stock). */
export function defaultAssetAccount(assetType: string): string {
  const c = assetType.toLowerCase();
  if (c.includes("deposit")) return A.deposits;
  if (c.includes("fabric") || c.includes("stock")) return A.otherStock;
  if (c.includes("machine") || c.includes("table") || c.includes("tool")) return A.machinery;
  if (c.includes("furniture") || c.includes("shelf") || c.includes("electric")) return A.furniture;
  return A.otherFixed;
}

/* ───────────── Journal sources (where an automatic entry comes from) ───────────── */

export type Source =
  | "sale"
  | "order"
  | "bulk"
  | "corporate"
  | "purchase"
  | "wage"
  | "incentive"
  | "setup"
  | "supplier_payment"
  | "supplier_opening"
  | "opening_stock"
  | "partner_fabric"
  | "cash"
  | "bank_opening"
  | "journal";

export const SOURCE_LABEL: Record<Source, string> = {
  sale: "Fabric bill",
  order: "Stitching order",
  bulk: "Bulk order",
  corporate: "Corporate order",
  purchase: "Purchase",
  wage: "Tailor wage",
  incentive: "Incentive",
  setup: "Setup expense",
  supplier_payment: "Supplier payment",
  supplier_opening: "Supplier opening balance",
  opening_stock: "Opening stock",
  partner_fabric: "Partner's fabric",
  cash: "Cash / bank",
  bank_opening: "Bank opening balance",
  journal: "Journal voucher",
};

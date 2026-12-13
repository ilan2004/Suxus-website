/* SUXUS shop details for the ported finance screens (letterheads on printed statements, time zone). */
import { api } from "@/finance/lib/api";

export interface PublicSettings {
  appName: string;
  companyLegalName: string;
  vatNumber: string | null;
  crNumber: string | null;
  logoUrl: string | null;
  primaryColor: string | null;
  themeColors: unknown;
  timezone: string;
  defaultCountryCode: string;
  defaultCountryDialCode: string;
  baseCurrency?: string;
  maintenanceMode: boolean;
  maintenanceBanner: string | null;
  address?: string;
  phone?: string;
}
export type Settings = PublicSettings & Record<string, unknown>;

const FALLBACK: PublicSettings = {
  appName: "SUXUS ERP",
  companyLegalName: "SUXUS Heritage Tailor",
  vatNumber: null,
  crNumber: null,
  logoUrl: null,
  primaryColor: null,
  themeColors: null,
  timezone: "Asia/Kolkata",
  defaultCountryCode: "IN",
  defaultCountryDialCode: "+91",
  baseCurrency: "INR",
  maintenanceMode: false,
  maintenanceBanner: null,
};

export const settingsService = {
  async getPublic(): Promise<PublicSettings> {
    try {
      return (await api.get<{ data: PublicSettings }>("/settings/public")).data.data ?? FALLBACK;
    } catch {
      return FALLBACK;
    }
  },
  async get(): Promise<Settings> {
    return (await settingsService.getPublic()) as Settings;
  },
};

/*
 * Stand-in for MERCON's axios client: the ported finance screens call api.get('/finance/reports/…') as before,
 * and each call goes to the financeApi server action, which answers from the SUXUS books.
 * Errors look like axios errors (err.response.data.error.message) so the screens' toasts keep working.
 */
import { financeApi } from "@/lib/actions/finance-api";

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  meta?: { page: number; per_page: number; total: number; total_pages: number };
  pagination?: { page: number; per_page: number; total: number; total_pages: number };
}
export interface ApiError {
  success: false;
  error: { code: string; message: string };
}

type Config = { params?: object; data?: unknown; responseType?: string; headers?: Record<string, string> };

function clean(o: object | undefined) {
  if (!o) return null;
  const out: Record<string, string | number | boolean | null> = {};
  for (const [k, v] of Object.entries(o)) {
    if (v === undefined) continue;
    out[k] = v === null || typeof v === "number" || typeof v === "boolean" ? v : String(v);
  }
  return out;
}

async function call<T = any>(method: string, url: string, params?: object, body?: unknown): Promise<{ data: T; status: number }> {
  const res = await financeApi(method, url, clean(params), body && typeof body === "object" && !(body instanceof FormData) ? (JSON.parse(JSON.stringify(body)) as Record<string, unknown>) : null);
  if (!res.ok) {
    const err = new Error(res.message) as Error & { response?: unknown; userMessage?: string; isAxiosError?: boolean };
    err.response = { status: res.status, data: { success: false, error: { code: res.code, message: res.message }, message: res.message } };
    err.userMessage = res.message;
    err.isAxiosError = true;
    throw err;
  }
  return { data: res.body as T, status: 200 };
}

/* eslint-disable @typescript-eslint/no-explicit-any */
export const api = {
  get: <T = any>(url: string, config?: Config) => call<T>("GET", url, config?.params),
  delete: <T = any>(url: string, config?: Config) => call<T>("DELETE", url, config?.params, config?.data),
  post: <T = any>(url: string, body?: unknown, config?: Config) => call<T>("POST", url, config?.params, body),
  put: <T = any>(url: string, body?: unknown, config?: Config) => call<T>("PUT", url, config?.params, body),
  patch: <T = any>(url: string, body?: unknown, config?: Config) => call<T>("PATCH", url, config?.params, body),
};

export function extractApiErrorMessage(error: any): string {
  if (!error) return "An unexpected error occurred.";
  const m = error?.response?.data?.error?.message || error?.userMessage || error?.message;
  return typeof m === "string" && m ? m : typeof error === "string" ? error : "An unexpected server error occurred.";
}

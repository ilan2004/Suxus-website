"use client";
/*
 * react-router-dom stand-ins for the finance screens ported from MERCON, on top of Next's App Router.
 * Paths are the same as in MERCON (/finance/…); the few MERCON screens SUXUS does not have are sent to the
 * nearest SUXUS screen (invoices → orders, bills → purchases, bank accounts → cash book).
 */
import NextLink from "next/link";
import { useParams as useNextParams, usePathname, useRouter, useSearchParams as useNextSearchParams } from "next/navigation";
import { forwardRef, useCallback, useMemo, type AnchorHTMLAttributes, type ReactNode } from "react";

const ELSEWHERE: [RegExp, string][] = [
  [/^\/finance\/invoices(\/.*)?$/, "/orders"],
  [/^\/finance\/credit-notes(\/.*)?$/, "/orders"],
  [/^\/finance\/bills(\/.*)?$/, "/purchases"],
  [/^\/finance\/supplier-credits(\/.*)?$/, "/suppliers"],
  [/^\/finance\/bank-accounts(\/.*)?$/, "/cash-book"],
  [/^\/finance\/contra(\/.*)?$/, "/cash-book"],
  [/^\/finance\/reconciliation(\/.*)?$/, "/cash-book"],
  [/^\/finance\/expenses(\/.*)?$/, "/setup-expenses"],
  [/^\/finance\/advances(\/.*)?$/, "/finance/journal-entries"],
  [/^\/finance\/periods(\/.*)?$/, "/finance/journal-entries"],
  [/^\/customers\/[^/]+$/, "/customers"],
  [/^\/trips(\/.*)?$/, "/orders"],
];

export type To = string | { pathname?: string; search?: string; hash?: string };

export function resolveTo(to: To): string {
  const s = typeof to === "string" ? to : `${to.pathname ?? ""}${to.search ?? ""}${to.hash ?? ""}`;
  const [path, rest = ""] = s.split(/(?=[?#])/);
  for (const [re, target] of ELSEWHERE) if (re.test(path)) return target;
  return path + (s.slice(path.length) || rest);
}

type LinkProps = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & { to: To; replace?: boolean; state?: unknown; children?: ReactNode };
export const Link = forwardRef<HTMLAnchorElement, LinkProps>(function Link({ to, replace, state: _state, ...rest }, ref) {
  return <NextLink ref={ref} href={resolveTo(to)} replace={replace} {...rest} />;
});
export const NavLink = Link;

type NavOpts = { replace?: boolean; state?: unknown };
export function useNavigate() {
  const router = useRouter();
  return useCallback(
    (to: To | number, opts?: NavOpts) => {
      if (typeof to === "number") {
        if (to < 0) router.back();
        else router.forward();
        return;
      }
      const href = resolveTo(to);
      if (opts?.replace) router.replace(href, { scroll: false });
      else router.push(href);
    },
    [router],
  );
}

type Init = URLSearchParams | string | Record<string, string | string[]> | [string, string][];
type Setter = (next: Init | ((prev: URLSearchParams) => Init), opts?: NavOpts) => void;

function toParams(init: Init): URLSearchParams {
  if (init instanceof URLSearchParams) return new URLSearchParams(init);
  if (typeof init === "string" || Array.isArray(init)) return new URLSearchParams(init as string);
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(init)) for (const x of Array.isArray(v) ? v : [v]) p.append(k, x);
  return p;
}

export function useSearchParams(): [URLSearchParams, Setter] {
  const sp = useNextSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const params = useMemo(() => new URLSearchParams(sp?.toString() ?? ""), [sp]);
  const set = useCallback<Setter>(
    (next, opts) => {
      const cur = new URLSearchParams(window.location.search);
      const p = toParams(typeof next === "function" ? next(cur) : next);
      const qs = p.toString();
      const href = `${pathname}${qs ? `?${qs}` : ""}`;
      // MERCON replaced filters in place by default; keep the back button for real navigation only
      if (opts?.replace === false) router.push(href, { scroll: false });
      else router.replace(href, { scroll: false });
    },
    [pathname, router],
  );
  return [params, set];
}

export function useParams<T extends Record<string, string | undefined> = Record<string, string | undefined>>(): T {
  const p = useNextParams() ?? {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(p)) out[k] = decodeURIComponent(Array.isArray(v) ? v.join("/") : String(v));
  return out as T;
}

export function useLocation() {
  const pathname = usePathname();
  const sp = useNextSearchParams();
  const search = sp?.toString() ? `?${sp.toString()}` : "";
  return { pathname, search, hash: typeof window !== "undefined" ? window.location.hash : "", state: null as unknown, key: `${pathname}${search}` };
}

export function Navigate({ to, replace }: { to: To; replace?: boolean }) {
  const navigate = useNavigate();
  useMemo(() => {
    if (typeof window !== "undefined") setTimeout(() => navigate(to, { replace }), 0);
  }, [navigate, to, replace]);
  return null;
}

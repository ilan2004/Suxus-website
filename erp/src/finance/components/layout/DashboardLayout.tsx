/* MERCON wrapped each page in its app shell; in SUXUS the (app) layout already does, so this only pads the page. */
import type { ReactNode } from "react";

export default function DashboardLayout({ children }: { children?: ReactNode; title?: string; active?: string; fixedViewport?: boolean }) {
  return <div className="finance-ui">{children}</div>;
}

"use server";

import { requireUser } from "@/lib/auth";
import { searchAll } from "@/lib/search";

export type { SearchHit } from "@/lib/search";

/** One search box for everything: customers, bills, orders, bulk orders, fabrics, suppliers, staff. */
export async function globalSearch(q: string) {
  const user = await requireUser();
  return searchAll(user.role, q);
}

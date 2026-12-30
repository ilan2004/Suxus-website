import type { MetadataRoute } from "next";
import { policies } from "@/lib/policy";
import { nav, SITE_URL } from "@/lib/site";

export const dynamic = "force-static";

export default function sitemap(): MetadataRoute.Sitemap {
  return [
    ...nav.map((n) => ({ url: `${SITE_URL}${n.href}`, changeFrequency: "monthly" as const, priority: n.href === "/" ? 1 : 0.8 })),
    ...policies.map((p) => ({ url: `${SITE_URL}${p.href}`, changeFrequency: "yearly" as const, priority: 0.3 })),
  ];
}

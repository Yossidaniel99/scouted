import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/legal";

export default function robots(): MetadataRoute.Robots {
  const base = siteUrl();
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/admin/"] },
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}

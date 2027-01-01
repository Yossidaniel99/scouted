import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/legal";

const PATHS = [
  "/",
  "/market",
  "/calls",
  "/calls/yesterday",
  "/duels",
  "/prospects",
  "/leaderboard",
  "/privacy",
  "/terms",
  "/data-deletion",
  "/signin",
];

export default function sitemap(): MetadataRoute.Sitemap {
  const base = siteUrl();
  return PATHS.map((path) => ({
    url: `${base}${path === "/" ? "" : path}`,
    changeFrequency: path === "/" ? "daily" : "weekly",
    priority: path === "/" ? 1 : 0.6,
  }));
}

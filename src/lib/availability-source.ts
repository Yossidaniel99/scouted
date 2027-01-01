import { injuryAvailabilityLabel } from "./injury-label";

export type AvailabilitySource = {
  kind: "injury" | "news";
  label: string;
  date: string;
  headline?: string;
  url?: string;
};

function isoDate(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : text.slice(0, 10);
}

/**
 * Prefer the most recently dated stored source. Injury rows and sourced
 * headlines are compared by date; nothing is invented.
 */
export function pickAvailabilitySource(input: {
  injured: boolean;
  injuryReason?: string | null;
  injuryDate?: string | Date | null;
  news?: Array<{ headline: string; publishedAt: string; url: string }>;
}): AvailabilitySource | null {
  const injuryDate = isoDate(input.injuryDate);
  const latestNews = [...(input.news ?? [])]
    .map((item) => ({ ...item, date: isoDate(item.publishedAt) }))
    .filter((item): item is typeof item & { date: string } => Boolean(item.date))
    .sort((a, b) => b.date.localeCompare(a.date))[0];

  const injuryLabel = input.injured
    ? [input.injuryReason || "Listed as unavailable", injuryAvailabilityLabel(input.injuryDate)]
        .filter(Boolean)
        .join(" · ")
    : null;

  if (latestNews && injuryDate && latestNews.date > injuryDate) {
    return {
      kind: "news",
      label: latestNews.headline,
      date: latestNews.date,
      headline: latestNews.headline,
      url: latestNews.url,
    };
  }
  if (latestNews && !injuryDate && input.injured) {
    return {
      kind: "news",
      label: latestNews.headline,
      date: latestNews.date,
      headline: latestNews.headline,
      url: latestNews.url,
    };
  }
  if (injuryLabel && injuryDate) {
    return { kind: "injury", label: injuryLabel, date: injuryDate };
  }
  if (injuryLabel) {
    return { kind: "injury", label: injuryLabel, date: injuryDate ?? "" };
  }
  if (latestNews) {
    return {
      kind: "news",
      label: latestNews.headline,
      date: latestNews.date,
      headline: latestNews.headline,
      url: latestNews.url,
    };
  }
  return null;
}

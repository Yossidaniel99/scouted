import { dayKeyInZone } from "./day-key";

function isoDate(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
}

function shortDate(value: string): string {
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

/**
 * API-Football injury rows store the fixture date the player is listed to miss,
 * not the day the report was published. Never label a future fixture as "reported".
 */
export function injuryAvailabilityLabel(
  injuryDate: string | Date | null | undefined,
  today = dayKeyInZone(new Date()),
): string | null {
  const date = isoDate(injuryDate);
  if (!date) return null;
  if (date > today) return `expected to miss match on ${shortDate(date)}`;
  if (date === today) return `listed for today's match (${shortDate(date)})`;
  return `listed to miss match on ${shortDate(date)}`;
}

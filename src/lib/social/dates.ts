import { DEFAULT_DAY_ZONE, dayKeyInZone } from "../day-key";
import { zonedLocalToUtc } from "../schedule";

export const SOCIAL_ZONE = DEFAULT_DAY_ZONE;

export function isIsoDate(value: string | null | undefined): value is string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const utc = new Date(Date.UTC(year!, month! - 1, day!));
  return (
    utc.getUTCFullYear() === year &&
    utc.getUTCMonth() === month! - 1 &&
    utc.getUTCDate() === day
  );
}

export function isoDate(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  const text = String(value);
  return text.length >= 10 ? text.slice(0, 10) : null;
}

export function shiftIsoDate(dayKey: string, deltaDays: number): string {
  const [year, month, day] = dayKey.split("-").map(Number);
  const cursor = new Date(Date.UTC(year!, month! - 1, day! + deltaDays));
  return cursor.toISOString().slice(0, 10);
}

export function jerusalemWeekday(dayKey: string): number {
  const [year, month, day] = dayKey.split("-").map(Number);
  const noon = zonedLocalToUtc(year!, month!, day!, 12, 0);
  const weekday = new Intl.DateTimeFormat("en-GB", {
    timeZone: SOCIAL_ZONE,
    weekday: "short",
  }).format(noon);
  const map: Record<string, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };
  return map[weekday] ?? 1;
}

export function jerusalemDayBounds(dayKey: string): { start: Date; end: Date } {
  const [year, month, day] = dayKey.split("-").map(Number);
  const start = zonedLocalToUtc(year!, month!, day!, 0, 0);
  const next = shiftIsoDate(dayKey, 1);
  const [ny, nm, nd] = next.split("-").map(Number);
  const end = zonedLocalToUtc(ny!, nm!, nd!, 0, 0);
  return { start, end };
}

export function todayJerusalem(now = new Date()): string {
  return dayKeyInZone(now, SOCIAL_ZONE);
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function shortDay(dayKey: string): string {
  const [, month, day] = dayKey.split("-").map(Number);
  return `${day} ${MONTHS_SHORT[(month ?? 1) - 1]}`;
}

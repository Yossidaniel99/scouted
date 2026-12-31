import { zonedLocalToUtc } from "./schedule";

const TIME_ZONE = "Asia/Jerusalem";
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

type WallDate = { year: number; month: number; day: number; weekday: number };

function wallDate(date: Date): WallDate {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((part) => part.type === type)?.value ?? "";
  const weekdayMap: Record<string, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };
  return {
    year: Number(read("year")),
    month: Number(read("month")),
    day: Number(read("day")),
    weekday: weekdayMap[read("weekday")] ?? 1,
  };
}

function addDays(year: number, month: number, day: number, delta: number) {
  const cursor = new Date(Date.UTC(year, month - 1, day + delta));
  return {
    year: cursor.getUTCFullYear(),
    month: cursor.getUTCMonth() + 1,
    day: cursor.getUTCDate(),
  };
}

/** ISO-8601 week key for a calendar date, e.g. 2026-W53. Week starts Monday. */
export function isoWeekKey(year: number, month: number, day: number): string {
  const date = new Date(Date.UTC(year, month - 1, day));
  const dayNum = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() + 4 - dayNum);
  const isoYear = date.getUTCFullYear();
  const yearStart = Date.UTC(isoYear, 0, 1);
  const week = Math.ceil(((date.getTime() - yearStart) / 86400000 + 1) / 7);
  return `${isoYear}-W${String(week).padStart(2, "0")}`;
}

export type SeasonWindow = {
  kind: "weekly" | "monthly";
  periodKey: string;
  startsAt: Date;
  endsAt: Date;
};

export function weeklyWindow(now = new Date()): SeasonWindow {
  const wall = wallDate(now);
  const monday = addDays(wall.year, wall.month, wall.day, 1 - wall.weekday);
  const nextMonday = addDays(monday.year, monday.month, monday.day, 7);
  const startsAt = zonedLocalToUtc(monday.year, monday.month, monday.day, 0, 0);
  const endsAt = zonedLocalToUtc(nextMonday.year, nextMonday.month, nextMonday.day, 0, 0);
  const periodKey = isoWeekKey(monday.year, monday.month, monday.day);
  return { kind: "weekly", periodKey, startsAt, endsAt };
}

export function monthlyWindow(now = new Date()): SeasonWindow {
  const wall = wallDate(now);
  const nextMonth = wall.month === 12 ? { year: wall.year + 1, month: 1 } : { year: wall.year, month: wall.month + 1 };
  const startsAt = zonedLocalToUtc(wall.year, wall.month, 1, 0, 0);
  const endsAt = zonedLocalToUtc(nextMonth.year, nextMonth.month, 1, 0, 0);
  const periodKey = `${wall.year}-${String(wall.month).padStart(2, "0")}`;
  return { kind: "monthly", periodKey, startsAt, endsAt };
}

export function seasonLabel(kind: "weekly" | "monthly", startsAt: string | Date): string {
  const date = startsAt instanceof Date ? startsAt : new Date(startsAt);
  const wall = wallDate(date);
  if (kind === "weekly") {
    return `Week of ${wall.day} ${MONTHS_SHORT[wall.month - 1]}`;
  }
  return `${MONTHS[wall.month - 1]} ${wall.year}`;
}

export function seasonReturnPct(input: {
  startValue: number;
  startBonusNet: number;
  liveValue: number;
  liveBonusNet: number;
}): number {
  const startEquity = input.startValue - input.startBonusNet;
  const bonusDuringSeason = input.liveBonusNet - input.startBonusNet;
  const liveEquity = input.liveValue - bonusDuringSeason;
  if (!(startEquity > 0)) return 0;
  return Math.round(((liveEquity - startEquity) / startEquity) * 10000) / 100;
}

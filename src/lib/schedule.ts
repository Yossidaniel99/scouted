const TIME_ZONE = "Asia/Jerusalem";
const SLOT_HOURS = [8, 20] as const;
export const MATCH_DURATION_MS = 135 * 60 * 1000;
export const POST_MATCH_DELAY_MS = 20 * 60 * 1000;

type WallParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function wallParts(date: Date, timeZone = TIME_ZONE): WallParts {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  }).formatToParts(date);
  const read = (type: Intl.DateTimeFormatPartTypes) =>
    Number(parts.find((part) => part.type === type)?.value ?? "0");
  return {
    year: read("year"),
    month: read("month"),
    day: read("day"),
    hour: read("hour"),
    minute: read("minute"),
    second: read("second"),
  };
}

export function zonedLocalToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone = TIME_ZONE,
): Date {
  const wanted = Date.UTC(year, month - 1, day, hour, minute, 0);
  let utc = wanted;
  for (let i = 0; i < 4; i += 1) {
    const parts = wallParts(new Date(utc), timeZone);
    const asUtc = Date.UTC(
      parts.year,
      parts.month - 1,
      parts.day,
      parts.hour,
      parts.minute,
      parts.second,
    );
    utc += wanted - asUtc;
  }
  return new Date(utc);
}

function addUtcDays(year: number, month: number, day: number, delta: number) {
  const cursor = new Date(Date.UTC(year, month - 1, day + delta));
  return {
    year: cursor.getUTCFullYear(),
    month: cursor.getUTCMonth() + 1,
    day: cursor.getUTCDate(),
  };
}

function slotsAround(now: Date): Date[] {
  const today = wallParts(now);
  const days = [-1, 0, 1].map((delta) =>
    addUtcDays(today.year, today.month, today.day, delta),
  );
  const slots: Date[] = [];
  for (const day of days) {
    for (const hour of SLOT_HOURS) {
      slots.push(zonedLocalToUtc(day.year, day.month, day.day, hour, 0));
    }
  }
  return slots.sort((a, b) => a.getTime() - b.getTime());
}

export function mostRecentSlot(now = new Date()): Date {
  const slots = slotsAround(now).filter((slot) => slot.getTime() <= now.getTime());
  return slots[slots.length - 1] ?? slotsAround(now)[0]!;
}

export function nextSlot(now = new Date()): Date {
  const upcoming = slotsAround(now).find((slot) => slot.getTime() > now.getTime());
  if (upcoming) return upcoming;
  const tomorrow = addUtcDays(
    wallParts(now).year,
    wallParts(now).month,
    wallParts(now).day,
    1,
  );
  return zonedLocalToUtc(tomorrow.year, tomorrow.month, tomorrow.day, 8, 0);
}

export function parseKickoff(value: string | null | undefined): Date | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const iso = /Z$|[+-]\d{2}:\d{2}$/.test(trimmed) ? trimmed : `${trimmed}Z`;
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed);
}

export function estimatedMatchEnd(kickoff: Date): Date {
  return new Date(kickoff.getTime() + MATCH_DURATION_MS);
}

export function postMatchRefreshAt(kickoff: Date): Date {
  return new Date(estimatedMatchEnd(kickoff).getTime() + POST_MATCH_DELAY_MS);
}

export function formatJerusalem(value: string | Date | null): string {
  if (!value) return "not yet";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "not yet";
  const parts = wallParts(date);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)} Asia/Jerusalem`;
}

export function isFinishedStatus(status: string | null | undefined): boolean {
  const value = (status ?? "").trim().toUpperCase();
  return ["FT", "AET", "PEN", "AWD", "WO", "MATCH FINISHED", "FINISHED"].includes(
    value,
  );
}

export function isLiveStatus(status: string | null | undefined): boolean {
  const value = (status ?? "").trim().toUpperCase();
  return ["1H", "2H", "HT", "ET", "BT", "P", "LIVE", "IN PLAY"].includes(value);
}

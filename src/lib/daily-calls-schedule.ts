import { dayKeyInZone, nextDayKey, previousDayKey } from "./day-key";
import { zonedLocalToUtc } from "./schedule";

export const CALLS_TIME_ZONE = "Asia/Jerusalem";
/** Calls lock 30 minutes before the 08:00 daily price update. */
export const CALLS_LOCK_HOUR = 7;
export const CALLS_LOCK_MINUTE = 30;
/** New call window opens with the morning daily price update. */
export const CALLS_OPEN_HOUR = 8;
export const CALLS_OPEN_MINUTE = 0;

export type CallWindowStatus = "open" | "locked";

export type CallWindow = {
  callDay: string;
  resolveDay: string;
  status: CallWindowStatus;
  opensAt: Date;
  locksAt: Date;
  resolvesAfter: Date;
};

function parts(dayKey: string): { year: number; month: number; day: number } {
  const [year, month, day] = dayKey.split("-").map(Number);
  return { year: year!, month: month!, day: day! };
}

export function callOpenAt(callDay: string): Date {
  const { year, month, day } = parts(callDay);
  return zonedLocalToUtc(year, month, day, CALLS_OPEN_HOUR, CALLS_OPEN_MINUTE);
}

export function callLockAt(callDay: string): Date {
  const resolveDay = nextDayKey(callDay);
  const { year, month, day } = parts(resolveDay);
  return zonedLocalToUtc(year, month, day, CALLS_LOCK_HOUR, CALLS_LOCK_MINUTE);
}

export function callResolveAfter(callDay: string): Date {
  const resolveDay = nextDayKey(callDay);
  const { year, month, day } = parts(resolveDay);
  return zonedLocalToUtc(year, month, day, CALLS_OPEN_HOUR, CALLS_OPEN_MINUTE);
}

/**
 * Call day D opens at 08:00 Asia/Jerusalem on D and locks at 07:30 on D+1,
 * before that morning's daily price update. Resolution uses D+1 prices.
 */
export function callWindowAt(now = new Date()): CallWindow {
  const today = dayKeyInZone(now, CALLS_TIME_ZONE);
  const openToday = callOpenAt(today);
  const lockToday = zonedLocalToUtc(
    parts(today).year,
    parts(today).month,
    parts(today).day,
    CALLS_LOCK_HOUR,
    CALLS_LOCK_MINUTE,
  );

  if (now.getTime() >= openToday.getTime()) {
    return {
      callDay: today,
      resolveDay: nextDayKey(today),
      status: "open",
      opensAt: openToday,
      locksAt: callLockAt(today),
      resolvesAfter: callResolveAfter(today),
    };
  }

  const yesterday = previousDayKey(today);
  if (now.getTime() >= lockToday.getTime()) {
    return {
      callDay: yesterday,
      resolveDay: today,
      status: "locked",
      opensAt: callOpenAt(yesterday),
      locksAt: lockToday,
      resolvesAfter: openToday,
    };
  }

  return {
    callDay: yesterday,
    resolveDay: today,
    status: "open",
    opensAt: callOpenAt(yesterday),
    locksAt: lockToday,
    resolvesAfter: openToday,
  };
}

export function isCallWindowOpen(callDay: string, now = new Date()): boolean {
  const window = callWindowAt(now);
  return window.callDay === callDay && window.status === "open";
}

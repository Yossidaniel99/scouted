export const DEFAULT_DAY_ZONE = "Asia/Jerusalem";

export function isValidTimeZone(value: string | null | undefined): value is string {
  if (!value || value.length > 64) return false;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: value }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

export function dayKeyInZone(now: Date, timeZone = DEFAULT_DAY_ZONE): string {
  const zone = isValidTimeZone(timeZone) ? timeZone : DEFAULT_DAY_ZONE;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

export function previousDayKey(dayKey: string): string {
  const [year, month, day] = dayKey.split("-").map(Number);
  const cursor = new Date(Date.UTC(year!, month! - 1, day! - 1));
  return cursor.toISOString().slice(0, 10);
}

export function nextDayKey(dayKey: string): string {
  const [year, month, day] = dayKey.split("-").map(Number);
  const cursor = new Date(Date.UTC(year!, month! - 1, day! + 1));
  return cursor.toISOString().slice(0, 10);
}

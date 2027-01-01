/**
 * Club-calendar helpers for valuation.
 *
 * Form and minutes windows are counted in the club's matches (or the player's
 * last N appearances), never in empty calendar days. Off-season is the gap
 * after a club's last finished league match and before its first finished
 * match of the next season. An international break is a gap between two
 * consecutive club league matches longer than a normal weekly cycle.
 */

export const INTERNATIONAL_BREAK_MIN_GAP_DAYS = 10;

export type ClubFixtureLite = {
  date: string;
  season: number;
  teamId: number;
  leagueId?: number | null;
};

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
}

export function clubMatchDates(
  fixtures: readonly ClubFixtureLite[],
  teamId: number | null,
): string[] {
  if (teamId == null) return [];
  const dates = new Set<string>();
  for (const fixture of fixtures) {
    if (fixture.teamId !== teamId) continue;
    if (fixture.date) dates.add(fixture.date);
  }
  return [...dates].sort();
}

export function lastClubMatchOnOrBefore(dates: readonly string[], asOf: string): string | null {
  let last: string | null = null;
  for (const date of dates) {
    if (date <= asOf) last = date;
    else break;
  }
  return last;
}

export function nextClubMatchAfter(dates: readonly string[], asOf: string): string | null {
  for (const date of dates) {
    if (date > asOf) return date;
  }
  return null;
}

export function clubPlayedOn(dates: readonly string[], asOf: string): boolean {
  return dates.includes(asOf);
}

/** True when the club has no finished league match on `asOf`. */
export function isClubIdleDay(dates: readonly string[], asOf: string): boolean {
  return !clubPlayedOn(dates, asOf);
}

/**
 * Off-season: the club has already played, and either the next match belongs
 * to a later season or no next match is stored yet.
 */
export function isOffseasonDay(input: {
  asOf: string;
  dates: readonly string[];
  seasonByDate: ReadonlyMap<string, number>;
}): boolean {
  const last = lastClubMatchOnOrBefore(input.dates, input.asOf);
  if (!last || last === input.asOf) return false;
  const next = nextClubMatchAfter(input.dates, input.asOf);
  if (!next) return true;
  const lastSeason = input.seasonByDate.get(last);
  const nextSeason = input.seasonByDate.get(next);
  return lastSeason != null && nextSeason != null && nextSeason > lastSeason;
}

/** International break: idle day inside a long gap between two same-season club matches. */
export function isInternationalBreakDay(input: {
  asOf: string;
  dates: readonly string[];
  seasonByDate: ReadonlyMap<string, number>;
}): boolean {
  const last = lastClubMatchOnOrBefore(input.dates, input.asOf);
  const next = nextClubMatchAfter(input.dates, input.asOf);
  if (!last || last === input.asOf || !next) return false;
  const lastSeason = input.seasonByDate.get(last);
  const nextSeason = input.seasonByDate.get(next);
  if (lastSeason == null || nextSeason == null || lastSeason !== nextSeason) return false;
  return daysBetween(last, next) >= INTERNATIONAL_BREAK_MIN_GAP_DAYS;
}

export function isBreakDay(input: {
  asOf: string;
  dates: readonly string[];
  seasonByDate: ReadonlyMap<string, number>;
}): boolean {
  return isOffseasonDay(input) || isInternationalBreakDay(input);
}

/**
 * Season whose performance should price `asOf`. Before a club's first finished
 * match of the labelled season, keep using the previous season so July 1 does
 * not wipe standings or minutes.
 */
export function performanceSeasonForDate(input: {
  labelledSeason: number;
  asOf: string;
  clubFixtures: readonly ClubFixtureLite[];
  teamId: number | null;
}): number {
  if (input.teamId == null) return input.labelledSeason;
  const playedCurrent = input.clubFixtures.some(
    (fixture) =>
      fixture.teamId === input.teamId &&
      fixture.season === input.labelledSeason &&
      fixture.date <= input.asOf,
  );
  return playedCurrent ? input.labelledSeason : input.labelledSeason - 1;
}

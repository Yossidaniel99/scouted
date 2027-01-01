import { asNumber, sql } from "./db";
import { resolveFeeRights } from "./fee-rights";
import { SYNC_LEAGUES } from "./club-meta";
import { isInjuryReason, type SidelinedPeriod } from "./unused-season-damping";

/**
 * Injury-aware valuation.
 *
 * Unavailable (not benched):
 *  - the source lists the player as injured/ill (current injury listing, a current-season
 *    injury event on the latest club fixture, or a sidelined injury period covering today
 *    that is not contradicted by a later appearance), or
 *  - the player is absent from the matchday squad list (no source entry, not even an unused
 *    substitute) for the club's last ABSENCE_STREAK_FIXTURES or more finished league fixtures.
 * A row with played = false means the source listed him without minutes: unused substitute, benched.
 *
 * Unavailable players with 0 minutes this season are valued from the pre-absence baseline
 * (previous seasons only, current zero season excluded) and are not damped.
 * Long-absence decay: none for the first 3 months, then 2% per started month, floored at 85%.
 *
 * Fee anchor (all players): latest paid transfer within 4 years, decayed 15%/year since the
 * transfer and by the model's age curve for ageing since the transfer, blended into V with
 * weight 0.50 * (1 - years/4).
 */

export const ABSENCE_STREAK_FIXTURES = 3;
export const ABSENCE_GRACE_DAYS = 91;
export const ABSENCE_DECAY_PER_MONTH = 0.02;
export const ABSENCE_DECAY_FLOOR = 0.85;
export const FEE_WINDOW_YEARS = 4;
export const FEE_TIME_DECAY_PER_YEAR = 0.15;
export const FEE_MAX_WEIGHT = 0.5;
/** Players transferred before this age decay slowly until they reach it. */
export const FEE_YOUNG_AGE = 27;
export const FEE_YOUNG_TIME_DECAY_PER_YEAR = 0.05;

/**
 * Fee-anchor decay multiplier.
 * Normal: 15%/yr plus the age-curve change since the transfer (never an increase).
 * Young: if the player was under 27 at the transfer, the years spent under 27 decay at
 * 5%/yr with no age-curve reduction; years after turning 27 use the normal decay,
 * measured from age 27. Unknown age keeps the normal time decay.
 */
export function feeDecayFactor(years: number, age: number | null): number {
  const normal = (span: number, ageEnd: number | null, ageStart: number | null) => {
    let ageFactor = 1;
    if (ageEnd != null && ageStart != null && Number.isFinite(ageEnd) && Number.isFinite(ageStart)) {
      ageFactor = Math.min(1, Math.exp(ageTerm(ageEnd) - ageTerm(ageStart)));
    }
    return Math.pow(1 - FEE_TIME_DECAY_PER_YEAR, span) * ageFactor;
  };
  if (age == null || !Number.isFinite(age)) return normal(years, null, null);
  const ageAtTransfer = age - years;
  if (ageAtTransfer >= FEE_YOUNG_AGE) return normal(years, age, ageAtTransfer);
  const youngYears = Math.max(0, Math.min(years, FEE_YOUNG_AGE - ageAtTransfer));
  const laterYears = Math.max(0, years - youngYears);
  const young = Math.pow(1 - FEE_YOUNG_TIME_DECAY_PER_YEAR, youngYears);
  if (laterYears <= 0) return young;
  return young * normal(laterYears, age, FEE_YOUNG_AGE);
}

export type AvailabilityStatus = {
  unavailable: boolean;
  via: "injury" | "absent" | "injury+absent" | null;
  reason: string | null;
  since: string | null;
  absentStreak: number;
};

export type FeeAnchor = {
  /** Anchor fee for 100% of the economic rights. */
  fee: number;
  /** Actual reported payment, only for partial-rights deals. */
  reportedFee?: number;
  rightsPct?: number;
  date: string;
  adjustedFee: number;
  weight: number;
  reported: boolean;
  sourceName: string | null;
  sourceUrl: string | null;
  sourceDate: string | null;
  fromTeam: string | null;
  toTeam: string | null;
};

type FixtureLite = { fixtureId: number; date: string };

export type AvailabilityContext = {
  fixturesByTeam: Map<number, FixtureLite[]>;
  /** fixture ids where the source listed the player (played or unused substitute). */
  listedByPlayer: Map<number, Set<number>>;
  fixturesWithSquadList: Set<number>;
  /** fixture ids the player played (minutes > 0), any date this season. */
  playedDatesByPlayer: Map<number, string[]>;
  injuryReasonByPlayer: Map<number, string | null>;
  injuredFlagByPlayer: Map<number, { injured: boolean; date: string | null; reason: string | null }>;
  injuryEventsByPlayer: Map<number, Array<{ fixtureId: number; date: string; reason: string | null }>>;
  sidelinedByPlayer: Map<number, SidelinedPeriod[]>;
  feesByPlayer: Map<number, FeeAnchor[]>;
};

function iso(value: string | Date | null | undefined): string {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86_400_000);
}

export async function loadAvailabilityContext(season: number, asOfDate: string): Promise<AvailabilityContext> {
  const seasonStart = season + "-07-01";
  const leagueIds = SYNC_LEAGUES.map((l) => l.id);
  const [fixtures, listed, injuries, sidelined, flags, transfers, curated] = await Promise.all([
    sql<{ api_fixture_id: number; match_date: string | Date; home_team_id: number; away_team_id: number }>(
      "select api_fixture_id, match_date, home_team_id, away_team_id from fixtures " +
        "where season = $1 and league_id = any($2::int[]) and status in ('FT','AET','PEN') " +
        "and players_fetched = true and match_date >= $3::date and match_date <= $4::date",
      [season, leagueIds, seasonStart, asOfDate],
    ),
    sql<{ api_player_id: number; api_fixture_id: number; match_date: string | Date; played: boolean }>(
      "select api_player_id, api_fixture_id, match_date, played from player_match_stats where match_date >= $1::date",
      [seasonStart],
    ),
    sql<{ api_player_id: number; fixture_id: number; injury_date: string | Date; reason: string | null }>(
      "select api_player_id, fixture_id, injury_date, reason from player_injury_events where injury_date >= $1::date",
      [seasonStart],
    ),
    sql<{ api_player_id: number; start_date: string | Date; end_date: string | Date | null; sidelined_type: string }>(
      "select api_player_id, start_date, end_date, sidelined_type from player_sidelined_periods",
    ),
    sql<{ api_player_id: number; injured: boolean; injury_date: string | Date | null; injury_reason: string | null }>(
      "select api_player_id, injured, injury_date, injury_reason from players where merged_into is null and api_player_id is not null",
    ),
    sql<{
      api_player_id: number; transfer_date: string | Date; fee_millions: string | number | null;
      fee_text: string | null; from_team: string | null; to_team: string | null;
    }>(
      "select api_player_id, transfer_date, fee_millions, fee_text, from_team, to_team from player_transfers " +
        "where transfer_date >= ($1::date - interval '4 years') and transfer_date <= $1::date",
      [asOfDate],
    ),
    sql<{
      api_player_id: number; transfer_date: string | Date; fee_millions: string | number;
      source_name: string; source_url: string; source_date: string | Date;
      rights_pct: string | number | null;
    }>(
      "select api_player_id, transfer_date, fee_millions, source_name, source_url, source_date, rights_pct from curated_transfer_fees " +
        "where transfer_date >= ($1::date - interval '4 years') and transfer_date <= $1::date",
      [asOfDate],
    ).catch(() => []),
  ]);

  const fixturesByTeam = new Map<number, FixtureLite[]>();
  for (const f of fixtures) {
    const item = { fixtureId: Number(f.api_fixture_id), date: iso(f.match_date) };
    for (const team of [Number(f.home_team_id), Number(f.away_team_id)]) {
      const list = fixturesByTeam.get(team) ?? [];
      list.push(item);
      fixturesByTeam.set(team, list);
    }
  }
  for (const list of fixturesByTeam.values()) list.sort((a, b) => a.date.localeCompare(b.date) || a.fixtureId - b.fixtureId);

  const listedByPlayer = new Map<number, Set<number>>();
  const fixturesWithSquadList = new Set<number>();
  const playedDatesByPlayer = new Map<number, string[]>();
  for (const row of listed) {
    const set = listedByPlayer.get(row.api_player_id) ?? new Set<number>();
    set.add(Number(row.api_fixture_id));
    listedByPlayer.set(row.api_player_id, set);
    fixturesWithSquadList.add(Number(row.api_fixture_id));
    if (row.played) {
      const dates = playedDatesByPlayer.get(row.api_player_id) ?? [];
      dates.push(iso(row.match_date));
      playedDatesByPlayer.set(row.api_player_id, dates);
    }
  }

  const injuryEventsByPlayer = new Map<number, Array<{ fixtureId: number; date: string; reason: string | null }>>();
  for (const e of injuries) {
    const list = injuryEventsByPlayer.get(e.api_player_id) ?? [];
    list.push({ fixtureId: Number(e.fixture_id), date: iso(e.injury_date), reason: e.reason });
    injuryEventsByPlayer.set(e.api_player_id, list);
  }
  const sidelinedByPlayer = new Map<number, SidelinedPeriod[]>();
  for (const s of sidelined) {
    const list = sidelinedByPlayer.get(s.api_player_id) ?? [];
    list.push({ start: iso(s.start_date), end: s.end_date ? iso(s.end_date) : null, type: s.sidelined_type });
    sidelinedByPlayer.set(s.api_player_id, list);
  }
  const injuredFlagByPlayer = new Map<number, { injured: boolean; date: string | null; reason: string | null }>();
  for (const f of flags) {
    injuredFlagByPlayer.set(f.api_player_id, {
      injured: Boolean(f.injured),
      date: f.injury_date ? iso(f.injury_date) : null,
      reason: f.injury_reason,
    });
  }

  const sourceFeeKeys = new Set<string>();
  const feesByPlayer = new Map<number, FeeAnchor[]>();
  const push = (id: number, anchor: FeeAnchor) => {
    const list = feesByPlayer.get(id) ?? [];
    list.push(anchor);
    feesByPlayer.set(id, list);
  };
  for (const t of transfers) {
    const fee = t.fee_millions == null ? null : asNumber(t.fee_millions);
    const date = iso(t.transfer_date);
    if (fee != null && fee > 0) sourceFeeKeys.add(t.api_player_id + "|" + date);
    if (/loan/i.test(t.fee_text ?? "")) continue;
    if (fee == null || !(fee > 0)) continue;
    push(t.api_player_id, {
      fee, date, adjustedFee: fee, weight: 0, reported: false,
      sourceName: null, sourceUrl: null, sourceDate: null, fromTeam: t.from_team, toTeam: t.to_team,
    });
  }
  for (const c of curated) {
    const date = iso(c.transfer_date);
    if (sourceFeeKeys.has(c.api_player_id + "|" + date)) continue;
    const match = transfers.find((t) => t.api_player_id === c.api_player_id && iso(t.transfer_date) === date);
    let rights: ReturnType<typeof resolveFeeRights>;
    try {
      rights = resolveFeeRights(asNumber(c.fee_millions), c.rights_pct);
    } catch {
      continue;
    }
    push(c.api_player_id, {
      ...rights, date, adjustedFee: 0, weight: 0, reported: true,
      sourceName: c.source_name, sourceUrl: c.source_url, sourceDate: iso(c.source_date),
      fromTeam: match?.from_team ?? null, toTeam: match?.to_team ?? null,
    });
  }

  return {
    fixturesByTeam, listedByPlayer, fixturesWithSquadList, playedDatesByPlayer, injuryReasonByPlayer: new Map(),
    injuredFlagByPlayer, injuryEventsByPlayer, sidelinedByPlayer, feesByPlayer,
  };
}

export function availabilityFor(
  ctx: AvailabilityContext,
  player: { apiPlayerId: number | null; teamId: number | null },
  asOfDate: string,
): AvailabilityStatus {
  const none: AvailabilityStatus = { unavailable: false, via: null, reason: null, since: null, absentStreak: 0 };
  if (player.apiPlayerId == null || player.teamId == null) return none;
  const id = player.apiPlayerId;
  const fixtures = ctx.fixturesByTeam.get(player.teamId) ?? [];
  const listed = ctx.listedByPlayer.get(id) ?? new Set<number>();
  const playedDates = ctx.playedDatesByPlayer.get(id) ?? [];

  // Trailing absence streak: club fixtures, newest first, with no source entry.
  let streak = 0;
  let streakStart: string | null = null;
  for (let i = fixtures.length - 1; i >= 0; i -= 1) {
    if (listed.has(fixtures[i]!.fixtureId)) break;
    if (!ctx.fixturesWithSquadList.has(fixtures[i]!.fixtureId)) break;
    streak += 1;
    streakStart = fixtures[i]!.date;
  }
  const absent = streak >= ABSENCE_STREAK_FIXTURES;

  // Injury record.
  let injuryReason: string | null = null;
  let injurySince: string | null = null;
  let injury = false;
  const flag = ctx.injuredFlagByPlayer.get(id);
  if (flag?.injured && (flag.reason == null || isInjuryReason(flag.reason))) {
    injury = true;
    injuryReason = flag.reason && isInjuryReason(flag.reason) ? flag.reason : null;
    injurySince = flag.date;
  }
  const latest = fixtures[fixtures.length - 1];
  if (!injury && latest) {
    const events = ctx.injuryEventsByPlayer.get(id) ?? [];
    const onLatest = events.find((e) => (e.fixtureId === latest.fixtureId || e.date === latest.date) && isInjuryReason(e.reason));
    if (onLatest) {
      injury = true;
      injuryReason = onLatest.reason;
      injurySince = onLatest.date;
    }
  }
  if (!injury) {
    for (const p of ctx.sidelinedByPlayer.get(id) ?? []) {
      if (!isInjuryReason(p.type)) continue;
      if (p.start > asOfDate) continue;
      if (p.end != null && p.end < asOfDate) continue;
      // An open-ended period is stale once the player has appeared since it began.
      const appearedLater = playedDates.some((d) => d > p.start) || [...listed].length > 0 && fixtures.some((f) => f.date > p.start && listed.has(f.fixtureId));
      if (appearedLater) continue;
      injury = true;
      injuryReason = p.type;
      injurySince = p.start;
      break;
    }
  }

  if (!injury && !absent) return { ...none, absentStreak: streak };
  if (!injury && absent) {
    // Squad absence alone means not selected, not unavailable. Shown honestly, no injury label.
    return {
      unavailable: false,
      via: "absent",
      reason: "Not in matchday squad since " + streakStart,
      since: streakStart,
      absentStreak: streak,
    };
  }
  const via = injury && absent ? "injury+absent" : injury ? "injury" : "absent";
  let reason: string;
  if (injury) {
    reason = injuryReason ? "Injury: " + injuryReason : "Listed as injured";
    if (absent && streakStart) reason += " · not in matchday squad since " + streakStart;
  } else {
    reason = "Not in matchday squad since " + streakStart;
  }
  const sinceCandidates = [injury ? injurySince : null, absent ? streakStart : null].filter((d): d is string => !!d);
  sinceCandidates.sort();
  return { unavailable: true, via, reason, since: sinceCandidates[0] ?? null, absentStreak: streak };
}

/** True when the source has no entry for this player in this fixture (not even unused substitute). */
export function absentFromSquad(ctx: AvailabilityContext, apiPlayerId: number, fixtureId: number): boolean {
  return !(ctx.listedByPlayer.get(apiPlayerId)?.has(fixtureId) ?? false);
}

export function absenceDecay(since: string | null, asOfDate: string): number {
  if (!since) return 1;
  const days = daysBetween(since, asOfDate);
  if (days <= ABSENCE_GRACE_DAYS) return 1;
  const months = Math.ceil((days - ABSENCE_GRACE_DAYS) / 30.44);
  return Math.max(ABSENCE_DECAY_FLOOR, 1 - ABSENCE_DECAY_PER_MONTH * months);
}

function ageTerm(age: number): number {
  const dev = (age - 24) / 5;
  return -0.8278 * dev + 0.1393 * dev * dev - 0.714 * (Math.max(0, age - 29) / 5);
}

export function feeAnchorFor(
  ctx: AvailabilityContext,
  apiPlayerId: number | null,
  asOfDate: string,
  age: number | null,
): FeeAnchor | null {
  if (apiPlayerId == null) return null;
  const list = ctx.feesByPlayer.get(apiPlayerId);
  if (!list || list.length === 0) return null;
  const latest = [...list].sort((a, b) => b.date.localeCompare(a.date))[0]!;
  const years = Math.max(0, daysBetween(latest.date, asOfDate) / 365.25);
  if (years > FEE_WINDOW_YEARS) return null;
  const adjustedFee = latest.fee * feeDecayFactor(years, age);
  const weight = FEE_MAX_WEIGHT * Math.max(0, 1 - years / FEE_WINDOW_YEARS);
  return { ...latest, adjustedFee: Math.round(adjustedFee * 100) / 100, weight: Math.round(weight * 1000) / 1000 };
}

export function blendFee(value: number, anchor: FeeAnchor | null): number {
  if (!anchor || !(anchor.weight > 0)) return value;
  return Math.round(((1 - anchor.weight) * value + anchor.weight * anchor.adjustedFee) * 100) / 100;
}

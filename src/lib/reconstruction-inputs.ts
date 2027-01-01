import { SYNC_LEAGUE_BY_ID, type PositionGroup } from "./club-meta";
import { europeanSeasonYear } from "./league-season";
import { resolvePlayerAge } from "./player-age";
import {
  clubMatchDates,
  isClubIdleDay,
  performanceSeasonForDate,
  type ClubFixtureLite,
} from "./break-calendar";
import { addUtcDays, eachUtcDate, type ReconstructionDayInput } from "./price-reconstruction";
import {
  buildSeasonBaseline,
  leagueChangeWeightFor,
  leagueStrengthFor,
  type RecentFormInput,
  type SeasonStatSlice,
} from "./valuation";
import {
  isLoanFee,
  transferDestinationRejected,
} from "./transfer-guard";

export type ReconstructionMatchRow = {
  match_date: string;
  api_team_id: number;
  league_id: number;
  minutes: number | null;
  rating: string | number | null;
  goals: number;
  assists: number;
  yellow_cards: number;
  red_cards: number;
  played: boolean;
  season: number;
};

export type ReconstructionTransferRow = {
  transfer_date: string;
  from_team_id: number;
  to_team_id: number;
  from_team?: string | null;
  to_team?: string | null;
  fee_text?: string | null;
};

export type ReconstructionSeasonStatRow = {
  season: number;
  league_id: number;
  team_id: number;
  minutes: number;
  rating: string | number | null;
  goals: number;
  assists: number;
  team_played: number | null;
};

export type ReconstructionFixtureRow = {
  match_date: string;
  league_id: number;
  season: number;
  home_team_id: number;
  away_team_id: number;
  home_goals: number | null;
  away_goals: number | null;
  status: string;
};

export type ReconstructionPlayerBio = {
  birthDate: string | null;
  storedAge: number | null;
  positionGroup: PositionGroup;
  teamId: number | null;
  leagueId: number | null;
  name?: string | null;
};

type ClubState = {
  teamId: number | null;
  leagueId: number | null;
};

type StandingSnap = {
  rank: number;
  points: number;
  played: number;
  teamCount: number;
};

function asNumber(value: string | number | null | undefined): number {
  if (typeof value === "number") return value;
  if (typeof value === "string") return Number(value);
  return Number(value ?? 0);
}

export function labelledSeasonForDate(date: string): number {
  return europeanSeasonYear(new Date(`${date}T12:00:00Z`));
}

function emptyForm(): RecentFormInput {
  return {
    gamesPlayed: 0,
    avgRating: null,
    totalMinutes: 0,
    goals: 0,
    assists: 0,
    yellowCards: 0,
    redCards: 0,
  };
}

function primarySeasonSlice(rows: ReconstructionSeasonStatRow[], season: number): SeasonStatSlice | null {
  const matching = rows.filter((row) => row.season === season && row.minutes > 0);
  if (matching.length === 0) return null;
  const best = [...matching].sort((a, b) => b.minutes - a.minutes)[0]!;
  return {
    season,
    minutes: best.minutes,
    rating: best.rating == null ? null : asNumber(best.rating),
    goals: best.goals,
    assists: best.assists,
    teamPlayed: best.team_played,
  };
}

function leagueForTeam(
  fixtures: ReconstructionFixtureRow[],
  teamId: number,
  date: string,
): number | null {
  let leagueId: number | null = null;
  let best = "";
  for (const fixture of fixtures) {
    if (fixture.match_date > date) continue;
    if (fixture.home_team_id !== teamId && fixture.away_team_id !== teamId) continue;
    if (fixture.match_date >= best) {
      best = fixture.match_date;
      leagueId = fixture.league_id;
    }
  }
  return leagueId;
}

function knownTeamIds(fixtures: ReconstructionFixtureRow[]): Set<number> {
  const ids = new Set<number>();
  for (const fixture of fixtures) {
    ids.add(fixture.home_team_id);
    ids.add(fixture.away_team_id);
  }
  return ids;
}

function usableTransfers(
  transfers: ReconstructionTransferRow[],
  playerName: string | null | undefined,
  fixtures: ReconstructionFixtureRow[],
): ReconstructionTransferRow[] {
  const known = knownTeamIds(fixtures);
  return transfers.filter(
    (transfer) =>
      !transferDestinationRejected({
        toTeamId: transfer.to_team_id,
        toTeam: transfer.to_team,
        playerName,
        knownTeamIds: known,
      }),
  );
}

function clubOnDate(
  date: string,
  transfers: ReconstructionTransferRow[],
  matches: ReconstructionMatchRow[],
  fallback: ClubState,
  fixtures: ReconstructionFixtureRow[] = [],
): ClubState {
  let teamId = fallback.teamId;
  let leagueId = fallback.leagueId;
  let clubDate = "";
  for (const match of matches) {
    if (match.match_date <= date && match.match_date >= clubDate) {
      clubDate = match.match_date;
      teamId = match.api_team_id || teamId;
      leagueId = match.league_id || leagueId;
    }
  }
  // A later transfer wins over an older appearance. Rows with no destination
  // club are ignored so an incomplete feed row cannot wipe the club.
  for (const transfer of transfers) {
    if (!transfer.to_team_id || transfer.transfer_date > date) continue;
    if (transfer.transfer_date < clubDate) continue;
    clubDate = transfer.transfer_date;
    teamId = transfer.to_team_id;
    leagueId = leagueForTeam(fixtures, teamId, date) ?? leagueId;
  }
  return { teamId, leagueId };
}

function ytdFromMatches(matches: ReconstructionMatchRow[], season: number, asOf: string): {
  slice: SeasonStatSlice;
  form: RecentFormInput;
  hadMatchData: boolean;
} {
  const seasonMatches = matches.filter((row) => row.season === season && row.match_date <= asOf);
  const played = seasonMatches.filter((row) => row.played && (row.minutes ?? 0) > 0);
  let minutes = 0;
  let goals = 0;
  let assists = 0;
  let ratingNum = 0;
  let ratingDen = 0;
  for (const row of played) {
    const mins = row.minutes ?? 0;
    minutes += mins;
    goals += row.goals;
    assists += row.assists;
    if (row.rating != null) {
      ratingNum += asNumber(row.rating) * mins;
      ratingDen += mins;
    }
  }
  // Last N appearances, not a calendar-day window.
  const recent = played.slice(-5);
  const form: RecentFormInput = recent.length === 0
    ? emptyForm()
    : {
        gamesPlayed: recent.length,
        avgRating: (() => {
          const rated = recent.filter((row) => row.rating != null);
          if (rated.length === 0) return null;
          return rated.reduce((sum, row) => sum + asNumber(row.rating), 0) / rated.length;
        })(),
        totalMinutes: recent.reduce((sum, row) => sum + (row.minutes ?? 0), 0),
        goals: recent.reduce((sum, row) => sum + row.goals, 0),
        assists: recent.reduce((sum, row) => sum + row.assists, 0),
        yellowCards: recent.reduce((sum, row) => sum + row.yellow_cards, 0),
        redCards: recent.reduce((sum, row) => sum + row.red_cards, 0),
      };
  return {
    slice: {
      season,
      minutes,
      rating: ratingDen > 0 ? ratingNum / ratingDen : null,
      goals,
      assists,
      teamPlayed: null,
    },
    form,
    hadMatchData: seasonMatches.length > 0,
  };
}

export function buildStandingsTimeline(fixtures: ReconstructionFixtureRow[]): Map<string, Map<number, StandingSnap>> {
  const byLeagueSeason = new Map<string, ReconstructionFixtureRow[]>();
  for (const fixture of fixtures) {
    if (!["FT", "AET", "PEN"].includes(fixture.status)) continue;
    if (fixture.home_goals == null || fixture.away_goals == null) continue;
    const key = `${fixture.league_id}:${fixture.season}`;
    const list = byLeagueSeason.get(key) ?? [];
    list.push(fixture);
    byLeagueSeason.set(key, list);
  }

  const timeline = new Map<string, Map<number, StandingSnap>>();
  for (const [key, list] of byLeagueSeason) {
    list.sort((a, b) => a.match_date.localeCompare(b.match_date));
    const table = new Map<number, { points: number; played: number; gd: number }>();
    const ensure = (teamId: number) => {
      const row = table.get(teamId) ?? { points: 0, played: 0, gd: 0 };
      table.set(teamId, row);
      return row;
    };
    let cursor = 0;
    const dates = [...new Set(list.map((row) => row.match_date))].sort();
    for (const date of dates) {
      while (cursor < list.length && list[cursor]!.match_date <= date) {
        const fixture = list[cursor]!;
        const home = ensure(fixture.home_team_id);
        const away = ensure(fixture.away_team_id);
        home.played += 1;
        away.played += 1;
        home.gd += (fixture.home_goals ?? 0) - (fixture.away_goals ?? 0);
        away.gd += (fixture.away_goals ?? 0) - (fixture.home_goals ?? 0);
        if ((fixture.home_goals ?? 0) > (fixture.away_goals ?? 0)) home.points += 3;
        else if ((fixture.home_goals ?? 0) < (fixture.away_goals ?? 0)) away.points += 3;
        else {
          home.points += 1;
          away.points += 1;
        }
        cursor += 1;
      }
      const ranked = [...table.entries()].sort((a, b) => {
        if (b[1].points !== a[1].points) return b[1].points - a[1].points;
        if (b[1].gd !== a[1].gd) return b[1].gd - a[1].gd;
        return a[0] - b[0];
      });
      const snap = new Map<number, StandingSnap>();
      ranked.forEach(([teamId, row], index) => {
        snap.set(teamId, {
          rank: index + 1,
          points: row.points,
          played: row.played,
          teamCount: ranked.length,
        });
      });
      timeline.set(`${key}:${date}`, snap);
    }
  }
  return timeline;
}

function standingOnDate(
  timeline: Map<string, Map<number, StandingSnap>>,
  leagueId: number | null,
  season: number,
  teamId: number | null,
  date: string,
): StandingSnap | null {
  if (leagueId == null || teamId == null) return null;
  let cursor = date;
  for (let i = 0; i < 400; i += 1) {
    const snap = timeline.get(`${leagueId}:${season}:${cursor}`)?.get(teamId);
    if (snap) return snap;
    cursor = addUtcDays(cursor, -1);
  }
  const previous = standingOnDateFallback(timeline, leagueId, season - 1, teamId, date);
  if (previous) return previous;
  // The club may have been looked up under the previous league after a transfer.
  for (const key of timeline.keys()) {
    const [keyLeague, keySeason] = key.split(":");
    if (Number(keySeason) !== season && Number(keySeason) !== season - 1) continue;
    if (Number(keyLeague) === leagueId) continue;
    const snap = standingOnDateFallback(timeline, Number(keyLeague), Number(keySeason), teamId, date);
    if (snap) return snap;
  }
  return null;
}

function standingOnDateFallback(
  timeline: Map<string, Map<number, StandingSnap>>,
  leagueId: number,
  season: number,
  teamId: number,
  date: string,
): StandingSnap | null {
  let cursor = date;
  for (let i = 0; i < 400; i += 1) {
    const snap = timeline.get(`${leagueId}:${season}:${cursor}`)?.get(teamId);
    if (snap) return snap;
    cursor = addUtcDays(cursor, -1);
  }
  return null;
}

function finishedClubFixtures(
  fixtures: ReconstructionFixtureRow[],
  teamId: number | null,
): ClubFixtureLite[] {
  if (teamId == null) return [];
  const out: ClubFixtureLite[] = [];
  for (const fixture of fixtures) {
    if (!["FT", "AET", "PEN"].includes(fixture.status)) continue;
    if (fixture.home_team_id !== teamId && fixture.away_team_id !== teamId) continue;
    out.push({
      date: fixture.match_date,
      season: fixture.season,
      teamId,
      leagueId: fixture.league_id,
    });
  }
  return out;
}

const LEAGUE_CHANGE_FULL_MATCHES_SAFE = 10;

function transferOnDate(transfers: ReconstructionTransferRow[], date: string): boolean {
  return transfers.some((row) => row.transfer_date === date && row.to_team_id);
}

/**
 * Point-in-time reconstruction inputs.
 * Idle club days (off-season and international breaks) carry the previous
 * day's inputs so a lack of fixtures cannot lower value. A club match or a
 * transfer recomputes. Current-season evidence is blended by club matches.
 */
export function buildReconstructionDays(input: {
  start: string;
  end: string;
  player: ReconstructionPlayerBio;
  matches: ReconstructionMatchRow[];
  transfers: ReconstructionTransferRow[];
  seasonStats: ReconstructionSeasonStatRow[];
  fixtures: ReconstructionFixtureRow[];
}): ReconstructionDayInput[] {
  const timeline = buildStandingsTimeline(input.fixtures);
  const days: ReconstructionDayInput[] = [];
  let carriedSlice: SeasonStatSlice | null = null;
  let carriedForm = emptyForm();
  let carriedDay: ReconstructionDayInput | null = null;
  const fallbackClub: ClubState = { teamId: input.player.teamId, leagueId: input.player.leagueId };
  const transfers = usableTransfers(input.transfers, input.player.name, input.fixtures);
  let priorLeagueId: number | null = null;
  let priorTeamId: number | null = null;
  let leagueMoveDate: string | null = null;
  let parentLeagueId: number | null = null;
  let priorMove: NonNullable<ReconstructionDayInput["modelInput"]["priorMove"]> | null = null;

  for (const date of eachUtcDate(input.start, input.end)) {
    const labelledSeason = labelledSeasonForDate(date);
    const club = clubOnDate(date, transfers, input.matches, fallbackClub, input.fixtures);
    if (priorLeagueId == null) priorLeagueId = club.leagueId;
    if (priorTeamId == null) priorTeamId = club.teamId;
    if (club.teamId != null && priorTeamId != null && club.teamId !== priorTeamId && leagueMoveDate == null && carriedDay) {
      leagueMoveDate = date;
      const loan = transfers.find((transfer) => transfer.transfer_date === date && isLoanFee(transfer.fee_text));
      parentLeagueId = loan ? priorLeagueId : null;
      priorMove = {
        leagueId: carriedDay.modelInput.leagueId ?? priorLeagueId,
        standingRank: carriedDay.modelInput.standingRank ?? null,
        leagueTeamCount: carriedDay.modelInput.leagueTeamCount ?? null,
        teamPlayed: carriedDay.modelInput.teamPlayed ?? null,
        teamPoints: carriedDay.modelInput.teamPoints ?? null,
        leagueStrength: leagueStrengthFor(carriedDay.modelInput.leagueId ?? priorLeagueId),
      };
    }
    const clubFixtures = finishedClubFixtures(input.fixtures, club.teamId);
    const matchDates = clubMatchDates(clubFixtures, club.teamId);
    const idle = carriedDay != null && isClubIdleDay(matchDates, date) && !transferOnDate(transfers, date);
    if (idle && carriedDay) {
      days.push({
        date,
        modelInput: { ...carriedDay.modelInput },
        recentForm: { ...carriedDay.recentForm },
        newsItems: [],
      });
      continue;
    }

    const season = performanceSeasonForDate({
      labelledSeason,
      asOf: date,
      clubFixtures,
      teamId: club.teamId,
    });
    const ytd = ytdFromMatches(input.matches, season, date);
    let currentSlice = ytd.slice;
    let form = ytd.form;
    if (!ytd.hadMatchData && carriedSlice && carriedSlice.season === season) {
      currentSlice = carriedSlice;
      form = carriedForm;
    } else if (ytd.hadMatchData) {
      carriedSlice = currentSlice;
      carriedForm = form;
    }

    const standing = standingOnDate(timeline, club.leagueId, season, club.teamId, date);
    // A club with no stored table cannot be priced. Carrying the previous
    // inputs keeps a summer move from walking the price down on a missing rank.
    const movedClub = transfers.some(
      (transfer) => transfer.to_team_id && transfer.transfer_date <= date,
    );
    if (carriedDay && standing == null && movedClub) {
      days.push({
        date,
        modelInput: { ...carriedDay.modelInput },
        recentForm: { ...carriedDay.recentForm },
        newsItems: [],
      });
      carriedDay = days[days.length - 1]!;
      continue;
    }
    const league = club.leagueId != null ? SYNC_LEAGUE_BY_ID.get(club.leagueId) : undefined;
    const prior1 = primarySeasonSlice(input.seasonStats, season - 1);
    const prior2 = primarySeasonSlice(input.seasonStats, season - 2);
    const baseline = buildSeasonBaseline([
      currentSlice.minutes > 0
        ? { ...currentSlice, teamPlayed: standing?.played ?? currentSlice.teamPlayed }
        : null,
      prior1,
      prior2,
    ]);

    const matchesAtNewClub =
      leagueMoveDate == null
        ? LEAGUE_CHANGE_FULL_MATCHES_SAFE
        : clubFixtures.filter((fixture) => fixture.date >= (leagueMoveDate ?? date) && fixture.date <= date).length;
    const day: ReconstructionDayInput = {
      date,
      modelInput: {
        age: resolvePlayerAge({
          birthDate: input.player.birthDate,
          storedAge: input.player.storedAge,
          asOfDate: date,
        }),
        positionGroup: input.player.positionGroup,
        leagueId: club.leagueId,
        priorLeagueStrength: leagueMoveDate == null ? null : leagueStrengthFor(priorLeagueId),
        leagueChangeWeight: leagueMoveDate == null ? 1 : leagueChangeWeightFor(matchesAtNewClub),
        parentLeagueId,
        priorMove,
        standingRank: standing?.rank ?? null,
        leagueTeamCount: standing?.teamCount ?? league?.teamCount ?? 20,
        teamPlayed: standing?.played ?? null,
        teamPoints: standing?.points ?? null,
        seasonMinutes: currentSlice.minutes,
        seasonRating: currentSlice.rating,
        seasonGoals: currentSlice.goals,
        seasonAssists: currentSlice.assists,
        recentAvgRating: form.avgRating,
        recentGamesCount: form.gamesPlayed,
        recentMinutes: form.totalMinutes,
        baseline,
      },
      recentForm: form,
      newsItems: [],
    };
    days.push(day);
    carriedDay = day;
  }

  return days;
}

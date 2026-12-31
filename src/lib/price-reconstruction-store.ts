import { asNumber, sql, withTransaction } from "./db";
import { extraLeaguesEnabled } from "./extra-leagues-flag";
import { visibleLeagues, SYNC_LEAGUE_BY_ID, type PositionGroup } from "./club-meta";
import { europeanSeasonYear } from "./league-season";
import { resolvePlayerAge } from "./player-age";
import { loadCalibratedLeagueStrengths } from "./league-calibration";
import {
  buildSeasonBaseline,
  type RecentFormInput,
  type SeasonStatSlice,
} from "./valuation";
import {
  RECONSTRUCTION_METHOD,
  addUtcDays,
  eachUtcDate,
  reconstructDailySeries,
  reconstructionWindow,
  type ReconstructionDayInput,
} from "./price-reconstruction";
import { displayedQuoteFromHistory, mergeQuoteHistory, type QuoteHistoryPoint } from "./quote-change";
import { invalidateMarketCache } from "./market-cache";

type PlayerRow = {
  id: string;
  api_player_id: number | null;
  birth_date: string | Date | null;
  age: number | null;
  position_group: PositionGroup;
  api_team_id: number | null;
  league_id: number | null;
  current_price: string | number;
  price_valued: boolean;
};

type MatchRow = {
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

type TransferRow = {
  transfer_date: string;
  from_team_id: number;
  to_team_id: number;
};

type SeasonStatRow = {
  season: number;
  league_id: number;
  team_id: number;
  minutes: number;
  rating: string | number | null;
  goals: number;
  assists: number;
  team_played: number | null;
};

type FixtureRow = {
  match_date: string;
  league_id: number;
  season: number;
  home_team_id: number;
  away_team_id: number;
  home_goals: number | null;
  away_goals: number | null;
  status: string;
};

type LiveJoin = {
  date: string;
  price: number;
};

type StandingSnap = {
  rank: number;
  points: number;
  played: number;
  teamCount: number;
};

function dateOnly(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function seasonForDate(date: string): number {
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

function primarySeasonSlice(rows: SeasonStatRow[], season: number): SeasonStatSlice | null {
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

type ClubState = {
  teamId: number | null;
  leagueId: number | null;
};

function clubOnDate(
  date: string,
  transfers: TransferRow[],
  matches: MatchRow[],
  fallback: ClubState,
): ClubState {
  let teamId = fallback.teamId;
  let leagueId = fallback.leagueId;
  for (const transfer of transfers) {
    if (transfer.transfer_date <= date && transfer.to_team_id) {
      teamId = transfer.to_team_id;
    }
  }
  for (let i = matches.length - 1; i >= 0; i -= 1) {
    const match = matches[i]!;
    if (match.match_date <= date) {
      teamId = match.api_team_id || teamId;
      leagueId = match.league_id || leagueId;
      break;
    }
  }
  return { teamId, leagueId };
}

function ytdFromMatches(matches: MatchRow[], season: number, asOf: string): {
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

function buildStandingsTimeline(fixtures: FixtureRow[]): Map<string, Map<number, StandingSnap>> {
  const byLeagueSeason = new Map<string, FixtureRow[]>();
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
  return null;
}

async function liveJoinForPlayer(playerId: string): Promise<LiveJoin | null> {
  const rows = await sql<{ price_date: string | Date; price: string | number; origin: string; factors: unknown }>(
    `select price_date, price, origin, factors
     from price_history
     where player_id = $1
     order by price_date asc`,
    [playerId],
  );
  if (rows.length === 0) return null;
  let resetIdx = -1;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const row = rows[i]!;
    const factors = row.factors;
    const hasReset =
      row.origin === "reset" ||
      (factors != null && typeof factors === "object" && !Array.isArray(factors) && "reset" in factors);
    if (hasReset) {
      resetIdx = i;
      break;
    }
  }
  const join = resetIdx >= 0 ? rows[resetIdx]! : rows[0]!;
  const date = dateOnly(join.price_date);
  if (!date) return null;
  return { date, price: asNumber(join.price) };
}

export async function reconstructPlayerFromStoredData(
  playerId: string,
): Promise<{ points: number; skipped: boolean; anchored: boolean }> {
  const players = await sql<PlayerRow>(
    `select id, api_player_id, birth_date, age, position_group, api_team_id, league_id,
            current_price, price_valued
     from players
     where id = $1 and merged_into is null
     limit 1`,
    [playerId],
  );
  const player = players[0];
  if (!player?.price_valued || player.api_player_id == null) {
    await sql(
      `insert into price_reconstruction_state (player_id, status, updated_at)
       values ($1, 'skipped', now())
       on conflict (player_id) do update set status = 'skipped', updated_at = now(), last_error = null`,
      [playerId],
    );
    return { points: 0, skipped: true, anchored: false };
  }

  const join = await liveJoinForPlayer(playerId);
  if (!join) {
    await sql(
      `insert into price_reconstruction_state (player_id, status, last_error, updated_at)
       values ($1, 'pending', 'no live price to join', now())
       on conflict (player_id) do update set status = 'pending', last_error = excluded.last_error, updated_at = now()`,
      [playerId],
    );
    return { points: 0, skipped: true, anchored: false };
  }

  const window = reconstructionWindow(join.date);
  const end = addUtcDays(join.date, -1);
  if (end < window.start) {
    return { points: 0, skipped: true, anchored: false };
  }

  const [matches, transfers, seasonStats, fixtures] = await Promise.all([
    sql<MatchRow>(
      `select s.match_date::text as match_date, s.api_team_id, s.league_id, s.minutes, s.rating,
              s.goals, s.assists, s.yellow_cards, s.red_cards, s.played, f.season
       from player_match_stats s
       join fixtures f on f.api_fixture_id = s.api_fixture_id
       where s.api_player_id = $1
         and s.match_date >= $2::date
         and s.match_date <= $3::date
       order by s.match_date asc, s.api_fixture_id asc`,
      [player.api_player_id, addUtcDays(window.start, -40), end],
    ),
    sql<TransferRow>(
      `select transfer_date::text as transfer_date, from_team_id, to_team_id
       from player_transfers
       where api_player_id = $1
       order by transfer_date asc`,
      [player.api_player_id],
    ),
    sql<SeasonStatRow>(
      `select season, league_id, team_id, minutes, rating, goals, assists, team_played
       from player_career_season_stats
       where api_player_id = $1`,
      [player.api_player_id],
    ),
    sql<FixtureRow>(
      `select match_date::text as match_date, league_id, season, home_team_id, away_team_id,
              home_goals, away_goals, status
       from fixtures
       where match_date >= $1::date and match_date <= $2::date
         and league_id = any($3::int[])`,
      [window.start, end, visibleLeagues(true).map((league) => league.id)],
    ),
  ]);

  const matchRows = matches.map((row) => ({
    ...row,
    match_date: dateOnly(row.match_date) ?? "",
    season: Number(row.season),
  }));
  const transferRows = transfers.map((row) => ({
    ...row,
    transfer_date: dateOnly(row.transfer_date) ?? "",
  }));
  const fixtureRows = fixtures.map((row) => ({
    ...row,
    match_date: dateOnly(row.match_date) ?? "",
  }));
  const timeline = buildStandingsTimeline(fixtureRows);

  const firstDataDate = [
    matchRows.find((row) => row.match_date >= window.start)?.match_date,
    seasonStats.some((row) => row.minutes > 0) ? window.start : null,
  ].find((value): value is string => Boolean(value));
  const start = firstDataDate && firstDataDate > window.start ? firstDataDate : window.start;

  const days: ReconstructionDayInput[] = [];
  let carriedSlice: SeasonStatSlice | null = null;
  let carriedForm = emptyForm();
  const fallbackClub: ClubState = { teamId: player.api_team_id, leagueId: player.league_id };

  for (const date of eachUtcDate(start, end)) {
    const season = seasonForDate(date);
    const club = clubOnDate(date, transferRows, matchRows, fallbackClub);
    const ytd = ytdFromMatches(matchRows, season, date);
    let currentSlice = ytd.slice;
    let form = ytd.form;
    let carried = false;
    if (!ytd.hadMatchData && carriedSlice && carriedSlice.season === season) {
      currentSlice = carriedSlice;
      form = carriedForm;
      carried = true;
    } else if (ytd.hadMatchData) {
      carriedSlice = currentSlice;
      carriedForm = form;
    }

    const standing = standingOnDate(timeline, club.leagueId, season, club.teamId, date);
    const league = club.leagueId != null ? SYNC_LEAGUE_BY_ID.get(club.leagueId) : undefined;
    const prior1 = primarySeasonSlice(seasonStats, season - 1);
    const prior2 = primarySeasonSlice(seasonStats, season - 2);
    const baseline = buildSeasonBaseline([
      currentSlice.minutes > 0
        ? { ...currentSlice, teamPlayed: standing?.played ?? currentSlice.teamPlayed }
        : null,
      prior1,
      prior2,
    ]);

    const birthDate = dateOnly(player.birth_date);
    days.push({
      date,
      modelInput: {
        age: resolvePlayerAge({
          birthDate,
          storedAge: player.age,
          asOfDate: date,
        }),
        positionGroup: player.position_group,
        leagueId: club.leagueId,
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
    });
    void carried;
  }

  const result = reconstructDailySeries({
    days,
    joinPrice: join.price,
    joinDate: join.date,
  });

  await withTransaction(async (tx) => {
    await tx.query("delete from price_reconstruction where player_id = $1", [playerId]);
    for (const point of result.points) {
      await tx.query(
        `insert into price_reconstruction
           (player_id, price_date, price, change_pct, target_price, factors, method)
         values ($1, $2::date, $3, $4, $5, $6::jsonb, $7)`,
        [
          playerId,
          point.date,
          point.price,
          point.changePct,
          point.targetPrice,
          JSON.stringify({
            method: RECONSTRUCTION_METHOD,
            capped: point.capped,
            anchored: result.anchored,
            joinFactor: Math.round(result.joinFactor * 1e6) / 1e6,
            joinMethod: result.anchored ? "level_rescale" : "direct",
            joinDate: join.date,
            joinPrice: join.price,
          }),
          RECONSTRUCTION_METHOD,
        ],
      );
    }
    await tx.query(
      `insert into price_reconstruction_state
         (player_id, status, join_date, join_price, anchored, point_count, updated_at, last_error)
       values ($1, 'complete', $2::date, $3, $4, $5, now(), null)
       on conflict (player_id) do update set
         status = 'complete',
         join_date = excluded.join_date,
         join_price = excluded.join_price,
         anchored = excluded.anchored,
         point_count = excluded.point_count,
         updated_at = now(),
         last_error = null`,
      [playerId, join.date, join.price, result.anchored, result.points.length],
    );
  });

  await refreshDisplayedHistoryQuotes(playerId);
  return { points: result.points.length, skipped: false, anchored: result.anchored };
}

export async function loadMergedQuoteHistory(playerId: string): Promise<QuoteHistoryPoint[]> {
  const [live, reconstructed] = await Promise.all([
    sql<{ price_date: string | Date; price: string | number; origin: string; factors: unknown }>(
      `select price_date, price, origin, factors
       from price_history where player_id = $1 order by price_date`,
      [playerId],
    ),
    sql<{ price_date: string | Date; price: string | number; change_pct: string | number; factors: unknown }>(
      `select price_date, price, change_pct, factors
       from price_reconstruction where player_id = $1 order by price_date`,
      [playerId],
    ).catch(() => []),
  ]);
  return mergeQuoteHistory(
    live.map((row) => ({
      date: dateOnly(row.price_date) ?? "",
      price: asNumber(row.price),
      origin: row.origin,
      factors: row.factors,
    })),
    reconstructed.map((row) => ({
      date: dateOnly(row.price_date) ?? "",
      price: asNumber(row.price),
      origin: RECONSTRUCTION_METHOD,
      factors: row.factors,
    })),
  );
}

/** Update sparkline and 7-day % from merged history. Never changes current_price or daily %. */
export async function refreshDisplayedHistoryQuotes(playerId: string): Promise<void> {
  const points = await loadMergedQuoteHistory(playerId);
  if (points.length === 0) return;
  const quote = displayedQuoteFromHistory(points);
  const { historyChangeFields } = await import("./history-changes");
  const fields = historyChangeFields(points);
  await sql(
    `update players
     set week_change_pct = $2,
         spark = $3::jsonb,
         change_7d_pct = $4,
         change_7d_from = $5::date,
         change_7d_to = $6::date,
         change_7d_days = $7,
         change_30d_pct = $8
     where id = $1`,
    [
      playerId,
      quote.weekChangePct,
      JSON.stringify(quote.spark),
      fields.change7dPct,
      fields.change7dFrom,
      fields.change7dTo,
      fields.change7dDays,
      fields.change30dPct,
    ],
  );
}

export async function reconstructPendingPlayers(limit = 80): Promise<number> {
  await loadCalibratedLeagueStrengths().catch(() => undefined);
  const pending = await sql<{ player_id: string }>(
    `select s.player_id
     from price_reconstruction_state s
     join players p on p.id = s.player_id
     where s.status in ('pending', 'in_progress', 'error')
     order by p.current_price desc, p.id asc
     limit $1`,
    [limit],
  );
  let processed = 0;
  for (const row of pending) {
    try {
      await sql(
        "update price_reconstruction_state set status = 'in_progress', updated_at = now() where player_id = $1",
        [row.player_id],
      );
      await reconstructPlayerFromStoredData(row.player_id);
      processed += 1;
    } catch (error) {
      await sql(
        `update price_reconstruction_state
         set status = 'error', last_error = $2, updated_at = now()
         where player_id = $1`,
        [row.player_id, error instanceof Error ? error.message : "unknown error"],
      );
    }
  }
  if (processed > 0) invalidateMarketCache();
  return processed;
}

export async function ensureReconstructionQueue(): Promise<void> {
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  await sql(
    `insert into price_reconstruction_state (player_id, status)
     select id, 'pending'
     from players
     where merged_into is null
       and active = true
       and price_valued = true
       and api_player_id is not null
       and league_id = any($1::int[])
     on conflict (player_id) do nothing`,
    [leagues],
  );
}

export async function reconstructionProgress(): Promise<{
  total: number;
  complete: number;
  pending: number;
  error: number;
  skipped: number;
  fixturesPending: number;
}> {
  const [states, fixtures] = await Promise.all([
    sql<{ status: string; cnt: string | number }>(
      "select status, count(*) as cnt from price_reconstruction_state group by status",
    ).catch(() => []),
    sql<{ cnt: string | number }>(
      `select count(*) as cnt
       from fixtures
       where status in ('FT', 'AET', 'PEN')
         and players_fetched = false
         and match_date >= (current_date - interval '365 days')
         and league_id = any($1::int[])`,
      [visibleLeagues(true).map((league) => league.id)],
    ).catch(() => [{ cnt: 0 }]),
  ]);
  let total = 0;
  let complete = 0;
  let pending = 0;
  let error = 0;
  let skipped = 0;
  for (const row of states) {
    const n = asNumber(row.cnt);
    total += n;
    if (row.status === "complete") complete += n;
    else if (row.status === "skipped") skipped += n;
    else pending += n;
    if (row.status === "error") error += n;
  }
  return {
    total,
    complete,
    pending,
    error,
    skipped,
    fixturesPending: asNumber(fixtures[0]?.cnt ?? 0),
  };
}

export async function markReconstructionPendingIfDataGrew(): Promise<void> {
  await sql(`
    update price_reconstruction_state s
    set status = 'pending', updated_at = now()
    where s.status = 'complete'
      and exists (
        select 1
        from players p
        join player_match_stats m on m.api_player_id = p.api_player_id
        where p.id = s.player_id
          and m.match_date >= (current_date - interval '365 days')
          and m.match_date > coalesce(s.updated_at::date - 1, date '1970-01-01')
      )
  `).catch(() => undefined);
}

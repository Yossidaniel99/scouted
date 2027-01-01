import { loadPriorSeasonStatsIfNeeded } from "@/lib/prior-seasons";
import { loadCareerChart, type CareerChartPayload } from "./career-store";
import { isMediaEnabled } from "./media-flag";
import { visibleLeagues, type PositionGroup } from "./club-meta";
import { extraLeaguesEnabled } from "./extra-leagues-flag";
import { asNumber, sql } from "./db";
import { seedLegacyPlayersIfNeeded } from "./universe-sync";
import { isValidPlayerAge } from "./player-age";
import { readMarketCache, writeMarketCache } from "./market-cache";

let priorSeasonStatsReady = false;

export type MarketTab = "all" | "hot" | "u23" | "movers" | "foryou";
export type AgeFilter = "all" | "u21" | "u23" | "24-27" | "28+";
export type MarketSort =
  | "price_desc"
  | "price_asc"
  | "change_desc"
  | "change_asc"
  | "rating_desc"
  | "hot";

export type DbPlayerRow = {
  id: string;
  api_player_id: number | null;
  name: string;
  short_name: string;
  initials: string;
  birth_date: string | Date | null;
  age: number | null;
  nationality: string | null;
  flag: string;
  position: string;
  position_group: PositionGroup;
  club: string;
  club_short: string;
  club_color: string;
  club_logo_url: string | null;
  photo_url: string | null;
  api_team_id: number | null;
  league_id: number | null;
  league: string;
  shirt_number: number | null;
  active: boolean;
  is_legacy_48: boolean;
  price_valued: boolean;
  season_appearances: number;
  season_lineups: number | null;
  season_minutes: number;
  season_rating: string | number | null;
  season_goals: number;
  season_assists: number;
  season_yellow_cards: number;
  season_red_cards: number;
  model_value: string | number | null;
  target_price: string | number | null;
  price_factors: unknown;
  current_price: string | number;
  prev_price: string | number;
  change_pct: string | number;
  week_change_pct: string | number;
  recent_avg_rating: string | number | null;
  recent_games_count: number;
  recent_minutes?: number | null;
  traded_volume_7d: string | number;
  spark: number[] | string;
  injured: boolean;
  injury_reason: string | null;
  injury_date: string | Date | null;
};

export type PlayerCardItem = {
  id: string;
  name: string;
  shortName: string;
  initials: string;
  flag: string;
  nationality: string | null;
  position: string;
  positionGroup: PositionGroup;
  club: string;
  clubShort: string;
  clubColor: string;
  clubLogoUrl: string | null;
  photoUrl: string | null;
  leagueId: number | null;
  league: string;
  shirtNumber: number | null;
  age: number | null;
  active: boolean;
  priceValued: boolean;
  price: number;
  changePct: number;
  recentAvgRating: number | null;
  recentGamesCount: number;
  recentMinutes: number;
  tradedVolume7d: number;
  injured: boolean;
  spark: number[];
  modelValue: number | null;
  seasonRating: number | null;
};

export type PlayerMatchLogRow = {
  apiFixtureId: number;
  matchDate: string;
  leagueId: number;
  opponentName: string;
  fixtureLabel: string;
  minutes: number | null;
  rating: number | null;
  goals: number;
  assists: number;
  yellowCards: number;
  redCards: number;
  played: boolean;
  source: string;
  sourceMissing?: boolean;
};

export type PlayerDetail = {
  player: PlayerCardItem & {
    birthDate: string | null;
    isLegacy48: boolean;
    modelValue: number | null;
    targetPrice: number | null;
    priceFactors: unknown;
    prevPrice: number;
    weekChangePct: number;
    injuryReason: string | null;
    injuryDate: string | null;
    season: {
      appearances: number;
      lineups: number | null;
      minutes: number;
      rating: number | null;
      goals: number;
      assists: number;
      yellowCards: number;
      redCards: number;
    };
  };
  matchLog: PlayerMatchLogRow[];
  priorSeasons: Array<{
    season: number;
    leagueId: number | null;
    appearances: number;
    minutes: number;
    rating: number | null;
    goals: number;
    assists: number;
    source: string;
  }>;
  priceHistory: Array<{
    date: string;
    price: number;
    changePct: number;
    factors: unknown;
    origin: string;
  }>;
  career: CareerChartPayload;
};

export type ClubOption = {
  apiTeamId: number;
  name: string;
  leagueId: number;
};

export type MarketQueryParams = {
  tab?: MarketTab;
  q?: string;
  leagueId?: number | null;
  clubId?: number | null;
  position?: PositionGroup | "ALL";
  age?: AgeFilter;
  sort?: MarketSort;
  page?: number;
  pageSize?: number;
};

export type MarketQueryResult = {
  items: PlayerCardItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  clubs: ClubOption[];
};

function parseSpark(raw: unknown, fallbackPrice: number): number[] {
  let arr: unknown = raw;
  if (typeof raw === "string") {
    try {
      arr = JSON.parse(raw);
    } catch {
      arr = [];
    }
  }
  if (Array.isArray(arr) && arr.length >= 2) {
    const nums = arr.map((v) => Number(v)).filter((n) => Number.isFinite(n));
    if (nums.length >= 2) return nums;
  }
  return [fallbackPrice, fallbackPrice];
}

function toCardItem(row: DbPlayerRow): PlayerCardItem {
  const price = asNumber(row.current_price);
  return {
    id: row.id,
    name: row.name,
    shortName: row.short_name,
    initials: row.initials,
    flag: row.flag,
    nationality: row.nationality,
    position: row.position,
    positionGroup: row.position_group,
    club: row.club,
    clubShort: row.club_short,
    clubColor: row.club_color,
    clubLogoUrl: isMediaEnabled() ? row.club_logo_url : null,
    photoUrl: isMediaEnabled() ? row.photo_url : null,
    leagueId: row.league_id,
    league: row.league,
    shirtNumber: row.shirt_number,
    age: isValidPlayerAge(row.age) ? row.age : null,
    active: row.active,
    priceValued: row.price_valued,
    price,
    changePct: asNumber(row.change_pct),
    recentAvgRating: row.recent_avg_rating == null ? null : asNumber(row.recent_avg_rating),
    recentGamesCount: row.recent_games_count,
    recentMinutes: row.recent_minutes == null ? 0 : asNumber(row.recent_minutes),
    tradedVolume7d: asNumber(row.traded_volume_7d),
    injured: row.injured,
    spark: parseSpark(row.spark, price),
    modelValue: row.model_value == null ? null : asNumber(row.model_value),
    seasonRating: row.season_rating == null ? null : asNumber(row.season_rating),
  };
}

function foldSearch(q: string): string {
  return q
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export async function queryMarketPlayers(
  params: MarketQueryParams,
): Promise<MarketQueryResult> {
  await seedLegacyPlayersIfNeeded();

  const tab: MarketTab = params.tab ?? "all";
  const pageSize = Math.max(10, Math.min(50, params.pageSize ?? 30));
  const page = Math.max(1, params.page ?? 1);
  const offset = (page - 1) * pageSize;

  const visibleIds = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const where: string[] = ["active = true"];
  const args: unknown[] = [];
  const pushArg = (val: unknown) => {
    args.push(val);
    return `$${args.length}`;
  };
  where.push(`league_id = any(${pushArg(visibleIds)}::int[])`);

  if (params.leagueId && visibleIds.includes(params.leagueId)) {
    where.push(`league_id = ${pushArg(params.leagueId)}`);
  }
  if (params.clubId && Number.isInteger(params.clubId)) {
    where.push(`api_team_id = ${pushArg(params.clubId)}`);
  }
  if (params.position && params.position !== "ALL") {
    where.push(`position_group = ${pushArg(params.position)}`);
  }

  const effectiveAge: AgeFilter = tab === "u23" ? "u23" : (params.age ?? "all");
  if (effectiveAge === "u21") {
    where.push("age is not null and age between 15 and 21");
  } else if (effectiveAge === "u23") {
    where.push("age is not null and age between 15 and 23");
  } else if (effectiveAge === "24-27") {
    where.push("age is not null and age between 24 and 27");
  } else if (effectiveAge === "28+") {
    where.push("age is not null and age between 28 and 45");
  }

  const qFolded = params.q ? foldSearch(params.q) : "";
  if (qFolded) {
    where.push(`search_text like ${pushArg(`%${qFolded}%`)}`);
  }

  let orderBy = "current_price desc, recent_avg_rating desc nulls last, name asc";
  if (tab === "hot" || params.sort === "hot") {
    orderBy = "traded_volume_7d desc, current_price desc, name asc";
  } else if (tab === "movers") {
    orderBy = "abs(change_pct) desc, current_price desc, name asc";
  } else if (params.sort === "price_asc") {
    orderBy = "current_price asc, name asc";
  } else if (params.sort === "change_desc") {
    orderBy = "change_pct desc, current_price desc, name asc";
  } else if (params.sort === "change_asc") {
    orderBy = "change_pct asc, current_price desc, name asc";
  } else if (params.sort === "rating_desc") {
    where.push("recent_avg_rating is not null");
    where.push("form_rank_ok = true");
    orderBy = "recent_avg_rating desc nulls last, season_minutes desc, current_price desc";
  }

  const whereSql = where.join(" and ");
  const cacheKey = JSON.stringify({
    tab,
    q: qFolded,
    leagueId: params.leagueId ?? null,
    clubId: params.clubId ?? null,
    position: params.position ?? "ALL",
    age: effectiveAge,
    sort: params.sort ?? "price_desc",
    page,
    pageSize,
    visibleIds,
    media: isMediaEnabled(),
  });
  const cached = readMarketCache<MarketQueryResult>(cacheKey);
  if (cached) return cached;

  const limitPlaceholder = `$${args.length + 1}`;
  const offsetPlaceholder = `$${args.length + 2}`;
  const cardColumns = `id, api_player_id, name, short_name, initials, birth_date, age, nationality, flag,
    position, position_group, club, club_short, club_color, club_logo_url, photo_url,
    api_team_id, league_id, league, shirt_number, active, is_legacy_48, price_valued,
    season_appearances, season_lineups, season_minutes, season_rating, season_goals, season_assists,
    season_yellow_cards, season_red_cards, model_value, target_price, current_price, prev_price,
    change_pct, week_change_pct, recent_avg_rating, recent_games_count, recent_minutes,
    traded_volume_7d, spark, injured, injury_reason, injury_date`;

  const [countRows, dataRows, clubRows] = await Promise.all([
    sql<{ cnt: string | number }>(
      `select count(*) as cnt from players where ${whereSql}`,
      args,
    ),
    sql<DbPlayerRow>(
      `select ${cardColumns} from players where ${whereSql} order by ${orderBy} limit ${limitPlaceholder} offset ${offsetPlaceholder}`,
      [...args, pageSize, offset],
    ),
    params.leagueId
      ? sql<{ api_team_id: number; name: string; league_id: number }>(
          "select api_team_id, name, league_id from teams where league_id = $1 and active = true order by name asc",
          [params.leagueId],
        )
      : sql<{ api_team_id: number; name: string; league_id: number }>(
          "select api_team_id, name, league_id from teams where league_id = any($1::int[]) and active = true order by name asc",
          [visibleIds],
        ),
  ]);

  const total = asNumber(countRows[0]?.cnt ?? 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return writeMarketCache(cacheKey, {
    items: dataRows.map(toCardItem),
    total,
    page: Math.min(page, totalPages),
    pageSize,
    totalPages,
    clubs: clubRows.map((c) => ({
      apiTeamId: c.api_team_id,
      name: c.name,
      leagueId: c.league_id,
    })),
  });
}

export async function getMergedPlayerRedirect(id: string): Promise<string | null> {
  const rows = await sql<{ merged_into: string | null }>(
    "select merged_into from players where id = $1 limit 1",
    [id],
  );
  return rows[0]?.merged_into ?? null;
}

type MatchLogDbRow = {
  api_fixture_id: number;
  match_date: string | Date;
  league_id: number;
  opponent_name: string;
  fixture_label: string;
  minutes: number | null;
  rating: string | number | null;
  goals: number;
  assists: number;
  yellow_cards: number;
  red_cards: number;
  played: boolean;
  source: string;
};

function matchDateText(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

/**
 * Finished fixtures of the player's current club that the source returned no
 * player entry for are shown as "No source entry". They are not stored and are
 * not labelled "Did not play", because the source did not say that.
 */
async function withMissingSourceFixtures(
  row: { api_player_id: number | null; api_team_id: number | null },
  matchRows: MatchLogDbRow[],
): Promise<PlayerDetail["matchLog"]> {
  const stored = matchRows.map((m) => ({
    apiFixtureId: m.api_fixture_id,
    matchDate: matchDateText(m.match_date),
    leagueId: m.league_id,
    opponentName: m.opponent_name,
    fixtureLabel: m.fixture_label,
    minutes: m.minutes,
    rating: m.rating == null ? null : asNumber(m.rating),
    goals: m.goals,
    assists: m.assists,
    yellowCards: m.yellow_cards,
    redCards: m.red_cards,
    played: m.played,
    source: m.source,
    sourceMissing: false,
  }));
  if (row.api_player_id == null || row.api_team_id == null) return stored;
  const since = stored.length > 0 ? stored[stored.length - 1].matchDate : "2026-08-01";
  const missing = await sql<{
    api_fixture_id: number;
    match_date: string | Date;
    league_id: number;
    home_team_id: number;
    home_team_name: string;
    away_team_name: string;
    home_goals: number | null;
    away_goals: number | null;
  }>(
    "select f.api_fixture_id, f.match_date, f.league_id, f.home_team_id, f.home_team_name, f.away_team_name, f.home_goals, f.away_goals " +
      "from fixtures f " +
      "where (f.home_team_id = $1 or f.away_team_id = $1) and f.status in ('FT','AET','PEN') and f.players_fetched = true " +
      "and f.match_date >= $3::date " +
      "and not exists (select 1 from player_match_stats s where s.api_fixture_id = f.api_fixture_id and s.api_player_id = $2) " +
      "order by f.match_date desc limit 15",
    [row.api_team_id, row.api_player_id, since],
  ).catch(() => []);
  const extra = missing.map((f) => {
    const score = f.home_goals != null && f.away_goals != null ? " (" + f.home_goals + "-" + f.away_goals + ")" : "";
    return {
      apiFixtureId: f.api_fixture_id,
      matchDate: matchDateText(f.match_date),
      leagueId: f.league_id,
      opponentName: f.home_team_id === row.api_team_id ? f.away_team_name : f.home_team_name,
      fixtureLabel: f.home_team_name + " vs " + f.away_team_name + score,
      minutes: null,
      rating: null,
      goals: 0,
      assists: 0,
      yellowCards: 0,
      redCards: 0,
      played: false,
      source: "none",
      sourceMissing: true,
    };
  });
  return [...stored, ...extra]
    .sort((a, b) => b.matchDate.localeCompare(a.matchDate) || b.apiFixtureId - a.apiFixtureId)
    .slice(0, 15);
}

export async function getPlayerDetailById(id: string): Promise<PlayerDetail | null> {
  await seedLegacyPlayersIfNeeded();
  const cachedDetail = readMarketCache<PlayerDetail>(`player-detail:${id}`);
  if (cachedDetail) return cachedDetail;
  if (!priorSeasonStatsReady) {
    try {
      const existing = await sql<{ cnt: string | number }>(
        "select count(*) as cnt from player_season_stats",
      );
      if (asNumber(existing[0]?.cnt ?? 0) === 0) {
        await loadPriorSeasonStatsIfNeeded();
      }
      priorSeasonStatsReady = true;
    } catch (error) {
      console.warn("[player] prior season stats load failed:", error instanceof Error ? error.message : String(error));
    }
  }
  const rows = await sql<DbPlayerRow>(
    `select * from players where id = $1 limit 1`,
    [id],
  );
  const row = rows[0];
  if (!row) return null;

  const { readChartSeries } = await import("./chart-series");
  const [matchRows, chartPoints, resetRows] = await Promise.all([
    row.api_player_id != null
      ? sql<{
          api_fixture_id: number;
          match_date: string | Date;
          league_id: number;
          opponent_name: string;
          fixture_label: string;
          minutes: number | null;
          rating: string | number | null;
          goals: number;
          assists: number;
          yellow_cards: number;
          red_cards: number;
          played: boolean;
          source: string;
        }>(
          `select api_fixture_id, match_date, league_id, opponent_name, fixture_label,
                  minutes, rating, goals, assists, yellow_cards, red_cards, played, source
           from player_match_stats
           where api_player_id = $1
           order by match_date desc, api_fixture_id desc
           limit 15`,
          [row.api_player_id],
        )
      : Promise.resolve([]),
    readChartSeries(row.id),
    sql<{
      price_date: string | Date;
      price: string | number;
      change_pct: string | number;
      factors: unknown;
      origin: string;
    }>(
      `select price_date, price, change_pct, factors, origin
       from price_history
       where player_id = $1
         and (
           origin = 'reset'
           or (jsonb_typeof(factors) = 'object' and factors ? 'reset')
         )
       order by price_date`,
      [row.id],
    ),
  ]);

  const priorSeasonRows =
    row.api_player_id != null
      ? await sql<{
          season: number;
          league_id: number | null;
          appearances: number;
          minutes: number;
          rating: string | number | null;
          goals: number;
          assists: number;
          source: string;
        }>(
          "select season, league_id, appearances, minutes, rating, goals, assists, source from player_season_stats where api_player_id = $1 order by season desc",
          [row.api_player_id],
        ).catch(() => [])
      : [];

  const resetByDate = new Map(
    resetRows.map((h) => [
      h.price_date instanceof Date
        ? h.price_date.toISOString().slice(0, 10)
        : String(h.price_date).slice(0, 10),
      h,
    ]),
  );
  const realignmentRows = await sql<{
    price_date: string | Date;
    price: string | number;
    change_pct: string | number;
    factors: unknown;
    origin: string;
  }>(
    "select price_date, price, change_pct, factors, origin from price_history " +
      "where player_id = $1 and jsonb_typeof(factors) = 'object' " +
      "and (factors ? 'realignment' or factors ? 'realignmentCorrected' or factors ? 'realignmentDamped' or factors ? 'realignmentCorrectedData' or factors ? 'realignmentInjuryFee' or factors ? 'realignmentInjuryTightened' or factors ? 'realignmentFeeWeight' or factors ? 'realignmentCuratedFees' or factors ? 'realignmentCuratedFees2' or factors ? 'realignmentCuratedFees3' or factors ? 'realignmentPartialRights' or factors ? 'realignmentYoungFee') " +
      "order by price_date",
    [row.id],
  ).catch(() => []);

  const realignmentByDate = new Map(
    realignmentRows.map((h) => [
      h.price_date instanceof Date
        ? h.price_date.toISOString().slice(0, 10)
        : String(h.price_date).slice(0, 10),
      h,
    ]),
  );
  const priceHistory: PlayerDetail["priceHistory"] = chartPoints.map((point) => {
    const reset = resetByDate.get(point.date);
    const realigned = realignmentByDate.get(point.date);
    const base = reset?.factors && typeof reset.factors === "object" && !Array.isArray(reset.factors)
      ? (reset.factors as Record<string, unknown>)
      : {};
    const extra = realigned?.factors && typeof realigned.factors === "object" && !Array.isArray(realigned.factors)
      ? (realigned.factors as Record<string, unknown>)
      : {};
    return {
      date: point.date,
      price: point.price,
      changePct: reset ? asNumber(reset.change_pct) : realigned ? asNumber(realigned.change_pct) : 0,
      factors: reset || realigned ? { ...base, ...extra } : {},
      origin: point.origin,
    };
  });
  for (const reset of [...resetRows, ...realignmentRows]) {
    const date =
      reset.price_date instanceof Date
        ? reset.price_date.toISOString().slice(0, 10)
        : String(reset.price_date).slice(0, 10);
    if (!priceHistory.some((point) => point.date === date)) {
      priceHistory.push({
        date,
        price: asNumber(reset.price),
        changePct: asNumber(reset.change_pct),
        factors: reset.factors,
        origin: reset.origin,
      });
    }
  }
  priceHistory.sort((a, b) => a.date.localeCompare(b.date));
  const career = await loadCareerChart(
    row.id,
    chartPoints
      .filter((point) => point.origin !== "model_reconstruction")
      .map((point) => ({
        date: point.date,
        price: point.price,
        origin: point.origin,
      })),
  );

  const card = toCardItem(row);
  const birthDate =
    row.birth_date instanceof Date
      ? row.birth_date.toISOString().slice(0, 10)
      : row.birth_date
        ? String(row.birth_date).slice(0, 10)
        : null;
  const injuryDate =
    row.injury_date instanceof Date
      ? row.injury_date.toISOString().slice(0, 10)
      : row.injury_date
        ? String(row.injury_date).slice(0, 10)
        : null;

  const detail = {
    player: {
      ...card,
      birthDate,
      isLegacy48: row.is_legacy_48,
      modelValue: row.model_value == null ? null : asNumber(row.model_value),
      targetPrice: row.target_price == null ? null : asNumber(row.target_price),
      priceFactors:
        typeof row.price_factors === "string"
          ? (() => { try { return JSON.parse(row.price_factors); } catch { return null; } })()
          : row.price_factors ?? null,
      prevPrice: asNumber(row.prev_price),
      weekChangePct: asNumber(row.week_change_pct),
      injuryReason: row.injury_reason,
      injuryDate,
      season: {
        appearances: row.season_appearances,
        lineups: row.season_lineups == null ? null : asNumber(row.season_lineups),
        minutes: row.season_minutes,
        rating: row.season_rating == null ? null : asNumber(row.season_rating),
        goals: row.season_goals,
        assists: row.season_assists,
        yellowCards: row.season_yellow_cards,
        redCards: row.season_red_cards,
      },
    },
    priorSeasons: priorSeasonRows.map((seasonRow) => ({
      season: seasonRow.season,
      leagueId: seasonRow.league_id,
      appearances: seasonRow.appearances,
      minutes: seasonRow.minutes,
      rating: seasonRow.rating == null ? null : asNumber(seasonRow.rating),
      goals: seasonRow.goals,
      assists: seasonRow.assists,
      source: seasonRow.source,
    })),
    matchLog: await withMissingSourceFixtures(row, matchRows),
    priceHistory,
    career,
  };
  return writeMarketCache(`player-detail:${id}`, detail, 15_000);
}

export async function getHomeHighlights(): Promise<{
  u23: PlayerCardItem[];
  movers: PlayerCardItem[];
  hot: PlayerCardItem[];
  topRated: PlayerCardItem[];
  countsByLeague: Array<{ league: string; leagueId: number | null; count: number }>;
  totalActive: number;
}> {
  await seedLegacyPlayersIfNeeded();
  const visibleIds = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const [u23Rows, moverRows, hotRows, ratedRows, leagueRows] = await Promise.all([
    sql<DbPlayerRow>(
      `select id, api_player_id, name, short_name, initials, birth_date, age, nationality, flag,
              position, position_group, club, club_short, club_color, club_logo_url, photo_url,
              api_team_id, league_id, league, shirt_number, active, is_legacy_48, price_valued,
              season_appearances, season_lineups, season_minutes, season_rating, season_goals, season_assists,
              season_yellow_cards, season_red_cards, model_value, target_price, current_price, prev_price,
              change_pct, week_change_pct, recent_avg_rating, recent_games_count, recent_minutes,
              traded_volume_7d, spark, injured, injury_reason, injury_date
       from players
       where active = true and league_id = any($1::int[]) and age is not null and age between 15 and 23
       order by current_price desc, recent_avg_rating desc nulls last
       limit 4`,
      [visibleIds],
    ),
    sql<DbPlayerRow>(
      `select id, api_player_id, name, short_name, initials, birth_date, age, nationality, flag,
              position, position_group, club, club_short, club_color, club_logo_url, photo_url,
              api_team_id, league_id, league, shirt_number, active, is_legacy_48, price_valued,
              season_appearances, season_lineups, season_minutes, season_rating, season_goals, season_assists,
              season_yellow_cards, season_red_cards, model_value, target_price, current_price, prev_price,
              change_pct, week_change_pct, recent_avg_rating, recent_games_count, recent_minutes,
              traded_volume_7d, spark, injured, injury_reason, injury_date
       from players
       where active = true and league_id = any($1::int[]) and change_pct <> 0
       order by abs(change_pct) desc, current_price desc
       limit 4`,
      [visibleIds],
    ),
    sql<DbPlayerRow>(
      `select id, api_player_id, name, short_name, initials, birth_date, age, nationality, flag,
              position, position_group, club, club_short, club_color, club_logo_url, photo_url,
              api_team_id, league_id, league, shirt_number, active, is_legacy_48, price_valued,
              season_appearances, season_lineups, season_minutes, season_rating, season_goals, season_assists,
              season_yellow_cards, season_red_cards, model_value, target_price, current_price, prev_price,
              change_pct, week_change_pct, recent_avg_rating, recent_games_count, recent_minutes,
              traded_volume_7d, spark, injured, injury_reason, injury_date
       from players
       where active = true and league_id = any($1::int[])
       order by traded_volume_7d desc, current_price desc
       limit 4`,
      [visibleIds],
    ),
    sql<DbPlayerRow>(
      `select id, api_player_id, name, short_name, initials, birth_date, age, nationality, flag,
              position, position_group, club, club_short, club_color, club_logo_url, photo_url,
              api_team_id, league_id, league, shirt_number, active, is_legacy_48, price_valued,
              season_appearances, season_lineups, season_minutes, season_rating, season_goals, season_assists,
              season_yellow_cards, season_red_cards, model_value, target_price, current_price, prev_price,
              change_pct, week_change_pct, recent_avg_rating, recent_games_count, recent_minutes,
              traded_volume_7d, spark, injured, injury_reason, injury_date
       from players
       where active = true and league_id = any($1::int[])
         and recent_avg_rating is not null
         and form_rank_ok = true
       order by recent_avg_rating desc, season_minutes desc
       limit 4`,
      [visibleIds],
    ),
    sql<{ league: string; league_id: number | null; cnt: string | number }>(
      `select league, league_id, count(*) as cnt
       from players
       where active = true and league_id = any($1::int[])
       group by league, league_id
       order by cnt desc`,
      [visibleIds],
    ),
  ]);

  const countsByLeague = leagueRows.map((r) => ({
    league: r.league,
    leagueId: r.league_id,
    count: asNumber(r.cnt),
  }));
  const totalActive = countsByLeague.reduce((acc, r) => acc + r.count, 0);

  return {
    u23: u23Rows.map(toCardItem),
    movers: moverRows.map(toCardItem),
    hot: hotRows.map(toCardItem),
    topRated: ratedRows.map(toCardItem),
    countsByLeague,
    totalActive,
  };
}

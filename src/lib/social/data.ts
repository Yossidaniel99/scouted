import { asNumber, sql } from "../db";
import { visibleLeagues } from "../club-meta";
import { extraLeaguesEnabled } from "../extra-leagues-flag";
import { FORM_RANK_MIN_MINUTES } from "../form-rank";
import { isValidPlayerAge } from "../player-age";
import {
  isReconstructionPoint,
  mergeQuoteHistory,
  RECONSTRUCTION_ORIGIN,
  type QuoteHistoryPoint,
} from "../quote-change";
import { isoWeekKey } from "../season-calendar";
import { jerusalemDayBounds, jerusalemWeekday, isoDate, shiftIsoDate, todayJerusalem } from "./dates";
import type {
  BoughtFact,
  FormFact,
  LeaderboardFact,
  MarketStatFact,
  MilestoneFact,
  MoverFact,
  PollFact,
  PostedRow,
  PostMatchFact,
  SocialFacts,
  WonderkidFact,
} from "./types";

const PLAYER_FILTER = `
  p.active = true
  and p.price_valued = true
  and p.rebase_pending = false
  and p.merged_into is null
`;

function visibleLeagueIds(): number[] {
  return visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
}

/** Some stored names contain HTML entities such as &apos;. Show the plain character. */
export function decodeNameEntities(value: string): string {
  return value
    .replace(/&apos;|&#0?39;/g, "'")
    .replace(/&quot;|&#0?34;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function pctChange(from: number, to: number): number {
  if (!(from > 0)) return 0;
  return Math.round(((to - from) / from) * 10000) / 100;
}

function parseSpark(value: unknown): number[] {
  if (Array.isArray(value)) return value.map((item) => asNumber(item)).filter((n) => Number.isFinite(n));
  if (typeof value === "string") {
    try {
      return parseSpark(JSON.parse(value));
    } catch {
      return [];
    }
  }
  return [];
}

type PlayerLite = {
  id: string;
  name: string;
  short_name: string;
  club: string;
  club_color: string;
  club_logo_url: string | null;
  photo_url: string | null;
  initials: string;
  current_price: string | number;
  change_pct: string | number;
  spark: unknown;
  recent_avg_rating: string | number | null;
};

export async function readPostedRows(date: string): Promise<PostedRow[]> {
  const from = shiftIsoDate(date, -3);
  try {
    const rows = await sql<{
      template_id: string;
      entity_id: string;
      post_date: string | Date;
      status: string;
    }>(
      `select template_id, entity_id, post_date, status
       from social_posts
       where status = 'posted'
         and post_date >= $1::date
         and post_date <= $2::date`,
      [from, date],
    );
    return rows.map((row) => ({
      template_id: row.template_id,
      entity_id: row.entity_id,
      post_date: isoDate(row.post_date) ?? date,
      status: row.status,
    }));
  } catch {
    return [];
  }
}

export async function recordSocialPost(input: {
  templateId: string;
  entityId: string;
  date: string;
  text: string;
  tweetId: string | null;
}): Promise<{ id: number }> {
  const rows = await sql<{ id: string | number }>(
    `insert into social_posts (template_id, entity_id, post_date, text, tweet_id, posted_at, status)
     values ($1, $2, $3::date, $4, $5, now(), 'posted')
     returning id`,
    [input.templateId, input.entityId, input.date, input.text, input.tweetId],
  );
  return { id: asNumber(rows[0]?.id ?? 0) };
}

async function moversForDate(date: string, isToday: boolean): Promise<{ risers: MoverFact[]; fallers: MoverFact[] } | null> {
  const leagues = visibleLeagueIds();
  if (isToday) {
    const risers = await sql<{
      id: string;
      name: string;
      short_name: string;
      change_pct: string | number;
      current_price: string | number;
    }>(
      `select p.id, p.name, p.short_name, p.change_pct, p.current_price
       from players p
       where ${PLAYER_FILTER}
         and p.league_id = any($1::int[])
         and p.change_pct > 0
       order by p.change_pct desc, p.id asc
       limit 3`,
      [leagues],
    );
    const fallers = await sql<{
      id: string;
      name: string;
      short_name: string;
      change_pct: string | number;
      current_price: string | number;
    }>(
      `select p.id, p.name, p.short_name, p.change_pct, p.current_price
       from players p
       where ${PLAYER_FILTER}
         and p.league_id = any($1::int[])
         and p.change_pct < 0
       order by p.change_pct asc, p.id asc
       limit 3`,
      [leagues],
    );
    if (risers.length < 3 || fallers.length < 3) return null;
    const mapRow = (row: (typeof risers)[number]): MoverFact => ({
      playerId: row.id,
      name: decodeNameEntities(row.name),
      shortName: decodeNameEntities(row.short_name),
      changePct: asNumber(row.change_pct),
      price: asNumber(row.current_price),
      priceDate: date,
    });
    return { risers: risers.map(mapRow), fallers: fallers.map(mapRow) };
  }

  const rows = await sql<{
    id: string;
    name: string;
    short_name: string;
    change_pct: string | number;
    price: string | number;
  }>(
    `select p.id, p.name, p.short_name, h.change_pct, h.price
     from price_history h
     join players p on p.id = h.player_id
     where h.price_date = $1::date
       and ${PLAYER_FILTER}
       and p.league_id = any($2::int[])
       and h.origin <> 'reset'`,
    [date, leagues],
  );
  if (rows.length < 6) return null;
  const mapped: MoverFact[] = rows.map((row) => ({
    playerId: row.id,
    name: decodeNameEntities(row.name),
    shortName: decodeNameEntities(row.short_name),
    changePct: asNumber(row.change_pct),
    price: asNumber(row.price),
    priceDate: date,
  }));
  const risers = mapped.filter((row) => row.changePct > 0).sort((a, b) => b.changePct - a.changePct).slice(0, 3);
  const fallers = mapped.filter((row) => row.changePct < 0).sort((a, b) => a.changePct - b.changePct).slice(0, 3);
  if (risers.length < 3 || fallers.length < 3) return null;
  return { risers, fallers };
}

async function inFormFact(): Promise<FormFact | null> {
  const leagues = visibleLeagueIds();
  const pool = await sql<{
    id: string;
    name: string;
    short_name: string;
    api_player_id: number | null;
    current_price: string | number;
    change_pct: string | number;
  }>(
    `select p.id, p.name, p.short_name, p.api_player_id, p.current_price, p.change_pct
     from players p
     where ${PLAYER_FILTER}
       and p.league_id = any($1::int[])
       and p.api_player_id is not null
       and p.recent_avg_rating is not null
     order by p.recent_avg_rating desc, p.recent_minutes desc
     limit 24`,
    [leagues],
  );

  let best: FormFact | null = null;
  for (const player of pool) {
    if (player.api_player_id == null) continue;
    const matches = await sql<{
      match_date: string | Date;
      minutes: number | null;
      rating: string | number | null;
      goals: number;
      assists: number;
    }>(
      `select match_date, minutes, rating, goals, assists
       from player_match_stats
       where api_player_id = $1
         and played = true
         and rating is not null
         and minutes is not null
         and minutes > 0
       order by match_date desc, api_fixture_id desc
       limit 5`,
      [player.api_player_id],
    );
    if (matches.length < 5) continue;
    let minutes = 0;
    let weighted = 0;
    let goals = 0;
    let assists = 0;
    for (const match of matches) {
      const mins = match.minutes ?? 0;
      minutes += mins;
      weighted += asNumber(match.rating) * mins;
      goals += match.goals ?? 0;
      assists += match.assists ?? 0;
    }
    if (minutes < FORM_RANK_MIN_MINUTES) continue;
    const avgRating = Math.round((weighted / minutes) * 100) / 100;
    const dates = matches
      .map((match) => isoDate(match.match_date))
      .filter((value): value is string => Boolean(value))
      .sort();
    const fact: FormFact = {
      playerId: player.id,
      name: decodeNameEntities(player.name),
      shortName: decodeNameEntities(player.short_name),
      avgRating,
      minutes,
      goals,
      assists,
      games: matches.length,
      fromDate: dates[0]!,
      toDate: dates[dates.length - 1]!,
      price: asNumber(player.current_price),
      changePct: asNumber(player.change_pct),
    };
    if (!best || fact.avgRating > best.avgRating || (fact.avgRating === best.avgRating && fact.minutes > best.minutes)) {
      best = fact;
    }
  }
  return best;
}

async function loadHistory(playerId: string): Promise<QuoteHistoryPoint[]> {
  const [live, recon] = await Promise.all([
    sql<{ price_date: string | Date; price: string | number; origin: string; factors: unknown }>(
      `select price_date, price, origin, factors
       from price_history
       where player_id = $1
       order by price_date`,
      [playerId],
    ),
    sql<{ price_date: string | Date; price: string | number }>(
      `select price_date, price
       from price_reconstruction
       where player_id = $1
       order by price_date`,
      [playerId],
    ).catch(() => []),
  ]);
  const livePoints: QuoteHistoryPoint[] = live.map((row) => ({
    date: isoDate(row.price_date) ?? "",
    price: asNumber(row.price),
    origin: row.origin,
    factors: row.factors,
  }));
  const reconPoints: QuoteHistoryPoint[] = recon.map((row) => ({
    date: isoDate(row.price_date) ?? "",
    price: asNumber(row.price),
    origin: RECONSTRUCTION_ORIGIN,
  }));
  return mergeQuoteHistory(livePoints, reconPoints);
}

function pointOnOrBefore(points: QuoteHistoryPoint[], day: string): QuoteHistoryPoint | null {
  let found: QuoteHistoryPoint | null = null;
  for (const point of points) {
    if (point.date <= day) found = point;
    else break;
  }
  return found;
}

async function boughtFact(date: string, isToday: boolean): Promise<BoughtFact | null> {
  const leagues = visibleLeagueIds();
  const shortlist = isToday
    ? await sql<{ id: string; name: string; short_name: string }>(
        `select p.id, p.name, p.short_name
         from players p
         where ${PLAYER_FILTER}
           and p.league_id = any($1::int[])
           and p.change_30d_pct is not null
           and p.change_30d_pct >= 3
         order by p.change_30d_pct desc, p.id asc
         limit 8`,
        [leagues],
      )
    : await sql<{ id: string; name: string; short_name: string }>(
        `select p.id, p.name, p.short_name
         from players p
         where ${PLAYER_FILTER}
           and p.league_id = any($1::int[])
         order by p.current_price desc
         limit 12`,
        [leagues],
      );

  const fromTarget = shiftIsoDate(date, -30);
  let best: BoughtFact | null = null;
  for (const player of shortlist) {
    const history = await loadHistory(player.id);
    if (history.length < 2) continue;
    const end = pointOnOrBefore(history, date);
    const start = pointOnOrBefore(history, fromTarget);
    if (!end || !start || start.date === end.date) continue;
    if (!(start.price > 0) || !(end.price > 0)) continue;
    const changePct = pctChange(start.price, end.price);
    if (!(changePct >= 3)) continue;
    const window = history.filter((point) => point.date >= start.date && point.date <= end.date);
    const includesReconstruction = window.some((point) => isReconstructionPoint(point));
    const fact: BoughtFact = {
      playerId: player.id,
      name: decodeNameEntities(player.name),
      shortName: decodeNameEntities(player.short_name),
      fromDate: start.date,
      toDate: end.date,
      fromPrice: start.price,
      toPrice: end.price,
      changePct,
      includesReconstruction,
    };
    if (!best || fact.changePct > best.changePct) best = fact;
    if (isToday && best) break;
  }
  return best;
}

async function wonderkidFact(date: string): Promise<WonderkidFact | null> {
  const leagues = visibleLeagueIds();
  const rows = await sql<{
    id: string;
    name: string;
    short_name: string;
    age: number | null;
    current_price: string | number;
    target_price: string | number | null;
    season_minutes: number;
    price_updated_at: string | Date | null;
  }>(
    `select p.id, p.name, p.short_name, p.age, p.current_price, p.target_price, p.season_minutes, p.price_updated_at
     from players p
     where ${PLAYER_FILTER}
       and p.league_id = any($1::int[])
       and p.injured = false
       and p.age between 15 and 21
       and p.target_price is not null
       and p.target_price > p.current_price * 1.15
       and p.season_minutes >= 180
     order by ((p.target_price - p.current_price) / p.current_price) desc, p.season_minutes desc
     limit 5`,
    [leagues],
  );
  for (const row of rows) {
    if (!isValidPlayerAge(row.age) || row.age > 21) continue;
    const target = asNumber(row.target_price);
    const price = asNumber(row.current_price);
    if (!(target > price) || !(price > 0)) continue;
    const asOf = isoDate(row.price_updated_at) ?? date;
    return {
      playerId: row.id,
      name: decodeNameEntities(row.name),
      shortName: decodeNameEntities(row.short_name),
      age: row.age,
      minutes: row.season_minutes,
      price,
      targetPrice: target,
      asOf,
    };
  }
  return null;
}

async function postMatchFacts(date: string, isToday: boolean): Promise<PostMatchFact[] | null> {
  const { start, end } = jerusalemDayBounds(date);
  const rows = await sql<{
    player_id: string;
    name: string;
    short_name: string;
    rating: string | number;
    minutes: number;
    match_date: string | Date;
    fixture_label: string;
    change_pct: string | number;
    current_price: string | number;
    hist_change: string | number | null;
    hist_price: string | number | null;
  }>(
    `select p.id as player_id, p.name, p.short_name, s.rating, s.minutes, s.match_date, s.fixture_label,
            p.change_pct, p.current_price, h.change_pct as hist_change, h.price as hist_price
     from fixtures f
     join player_match_stats s on s.api_fixture_id = f.api_fixture_id
     join players p on p.id = s.player_id
     left join price_history h on h.player_id = p.id and h.price_date = $1::date
     where f.status in ('FT', 'AET', 'PEN')
       and s.played = true
       and s.rating is not null
       and s.minutes is not null
       and s.minutes > 0
       and ${PLAYER_FILTER}
       and (
         f.match_date = $1::date
         or (f.kickoff_at is not null and f.kickoff_at >= $2 and f.kickoff_at < $3)
       )
     order by abs(coalesce(h.change_pct, p.change_pct)) desc
     limit 12`,
    [date, start.toISOString(), end.toISOString()],
  );
  const facts: PostMatchFact[] = [];
  for (const row of rows) {
    const changePct = isToday
      ? asNumber(row.change_pct)
      : row.hist_change == null
        ? NaN
        : asNumber(row.hist_change);
    if (!Number.isFinite(changePct) || changePct === 0) continue;
    facts.push({
      playerId: row.player_id,
      name: decodeNameEntities(row.name),
      shortName: decodeNameEntities(row.short_name),
      changePct,
      rating: asNumber(row.rating),
      minutes: row.minutes,
      matchDate: isoDate(row.match_date) ?? date,
      fixtureLabel: decodeNameEntities(row.fixture_label),
      price: isToday ? asNumber(row.current_price) : asNumber(row.hist_price ?? row.current_price),
    });
  }
  return facts.length > 0 ? facts : null;
}

async function leaderboardFact(date: string): Promise<LeaderboardFact | null> {
  if (jerusalemWeekday(date) !== 1) return null;
  const sunday = shiftIsoDate(date, -1);
  const [year, month, day] = sunday.split("-").map(Number);
  const periodKey = isoWeekKey(year!, month!, day!);
  const seasons = await sql<{
    id: string | number;
    period_key: string;
    status: "open" | "closed";
  }>(
    `select id, period_key, status
     from seasons
     where kind = 'weekly' and period_key = $1
     order by id desc
     limit 1`,
    [periodKey],
  );
  const season = seasons[0];
  if (!season) return null;
  const closed = season.status === "closed";
  const rankCol = closed ? "final_rank" : "live_rank";
  const pctCol = closed ? "end_return_pct" : "live_return_pct";
  const humans = await sql<{
    rank: number | null;
    nickname: string;
    display_name: string;
    is_bot: boolean;
    return_pct: string | number;
  }>(
    `select e.${rankCol} as rank, u.nickname, u.display_name, u.is_bot, e.${pctCol} as return_pct
     from season_entries e
     join users u on u.id = e.user_id
     where e.season_id = $1
       and u.deleted_at is null
       and u.is_bot = false
       and e.${rankCol} is not null
     order by e.${rankCol} asc
     limit 3`,
    [asNumber(season.id)],
  );
  // Bots are never shown on the social leaderboard.
  const rows = humans.map((row, index) => ({ ...row, rank: index + 1 }));
  if (rows.length < 3) return null;
  return {
    seasonId: asNumber(season.id),
    periodKey: season.period_key,
    closed,
    rows: rows.map((row) => ({
      rank: row.rank,
      nickname: decodeNameEntities(row.nickname),
      displayName: decodeNameEntities(row.display_name ?? row.nickname),
      isBot: row.is_bot,
      returnPct: asNumber(row.return_pct),
    })),
  };
}

async function pollFact(): Promise<PollFact | null> {
  const leagues = visibleLeagueIds();
  const rows = await sql<{
    id: string;
    name: string;
    short_name: string;
    traded_volume_7d: string | number;
    current_price: string | number;
    change_pct: string | number;
  }>(
    `select p.id, p.name, p.short_name, p.traded_volume_7d, p.current_price, p.change_pct
     from players p
     where ${PLAYER_FILTER}
       and p.league_id = any($1::int[])
       and p.traded_volume_7d > 0
     order by p.traded_volume_7d desc, p.id asc
     limit 1`,
    [leagues],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    playerId: row.id,
    name: decodeNameEntities(row.name),
    shortName: decodeNameEntities(row.short_name),
    volume7d: asNumber(row.traded_volume_7d),
    price: asNumber(row.current_price),
    changePct: asNumber(row.change_pct),
  };
}

async function milestoneFact(): Promise<MilestoneFact | null> {
  const leagues = visibleLeagueIds();
  const rows = await sql<{
    id: string;
    name: string;
    short_name: string;
    holders: string | number;
    current_price: string | number;
  }>(
    `select p.id, p.name, p.short_name, count(*)::int as holders, p.current_price
     from holdings h
     join users u on u.id = h.user_id
     join players p on p.id = h.player_id
     where u.is_bot = false
       and u.deleted_at is null
       and h.shares > 0
       and ${PLAYER_FILTER}
       and p.league_id = any($1::int[])
     group by p.id, p.name, p.short_name, p.current_price
     having count(*) > 0
     order by count(*) desc, p.current_price desc
     limit 1`,
    [leagues],
  );
  const row = rows[0];
  if (!row) return null;
  return {
    playerId: row.id,
    name: decodeNameEntities(row.name),
    shortName: decodeNameEntities(row.short_name),
    holders: asNumber(row.holders),
    price: asNumber(row.current_price),
  };
}

async function marketStatFact(date: string): Promise<MarketStatFact | null> {
  const { start, end } = jerusalemDayBounds(date);
  const rows = await sql<{ cnt: string | number }>(
    `select count(*)::int as cnt
     from trades t
     join users u on u.id = t.user_id
     where t.created_at >= $1
       and t.created_at < $2
       and u.is_bot = false
       and u.deleted_at is null`,
    [start.toISOString(), end.toISOString()],
  );
  const tradesToday = asNumber(rows[0]?.cnt ?? 0);
  if (!(tradesToday > 0)) return null;
  return { tradesToday, date };
}

export async function loadSocialFacts(date: string, now = new Date()): Promise<SocialFacts> {
  const isToday = date === todayJerusalem(now);
  // These facts only exist as current snapshots, so a past date cannot report them truthfully.
  const snapshotDate = isToday;
  const dataAsOf = now.toISOString();
  const [
    movers,
    inForm,
    bought,
    wonderkid,
    postMatch,
    leaderboard,
    poll,
    milestone,
    marketStat,
  ] = await Promise.all([
    moversForDate(date, isToday).catch(() => null),
    snapshotDate ? inFormFact().catch(() => null) : Promise.resolve(null),
    boughtFact(date, isToday).catch(() => null),
    snapshotDate ? wonderkidFact(date).catch(() => null) : Promise.resolve(null),
    postMatchFacts(date, isToday).catch(() => null),
    leaderboardFact(date).catch(() => null),
    snapshotDate ? pollFact().catch(() => null) : Promise.resolve(null),
    snapshotDate ? milestoneFact().catch(() => null) : Promise.resolve(null),
    marketStatFact(date).catch(() => null),
  ]);
  return {
    date,
    dataAsOf,
    movers,
    inForm,
    bought,
    wonderkid,
    postMatch,
    leaderboard,
    poll,
    milestone,
    marketStat,
  };
}

export async function loadPlayerCardRow(playerId: string): Promise<PlayerLite | null> {
  const rows = await sql<PlayerLite>(
    `select p.id, p.name, p.short_name, p.club, p.club_color, p.club_logo_url, p.photo_url, p.initials,
            p.current_price, p.change_pct, p.spark, p.recent_avg_rating
     from players p
     where p.id = $1
       and p.merged_into is null
     limit 1`,
    [playerId],
  );
  return rows[0] ?? null;
}

export function playerLiteToCardFields(row: PlayerLite) {
  return {
    playerId: row.id,
    name: decodeNameEntities(row.name),
    club: row.club,
    clubColor: row.club_color || "#1b2433",
    photoUrl: row.photo_url,
    clubLogoUrl: row.club_logo_url,
    initials: row.initials,
    price: asNumber(row.current_price),
    changePct: asNumber(row.change_pct),
    avgRating: row.recent_avg_rating == null ? null : asNumber(row.recent_avg_rating),
    spark: parseSpark(row.spark),
  };
}

export async function loadMoversCard(date: string, isToday: boolean) {
  return moversForDate(date, isToday);
}

export async function loadLeaderboardCard(date: string) {
  return leaderboardFact(date);
}

export async function loadMarketStatCard(date: string) {
  return marketStatFact(date);
}

export async function loadPostMatchCard(date: string, isToday: boolean) {
  return postMatchFacts(date, isToday);
}

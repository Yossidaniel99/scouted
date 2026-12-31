import { AsyncLocalStorage } from "node:async_hooks";
import { asNumber, sql } from "../db";
import { visibleLeagues } from "../club-meta";
import { extraLeaguesEnabled } from "../extra-leagues-flag";
import { FORM_RANK_MIN_MINUTES } from "../form-rank";
import { isValidPlayerAge } from "../player-age";
import {
  mergeQuoteHistory,
  RECONSTRUCTION_ORIGIN,
} from "../quote-change";
import { MODEL_META } from "../valuation";
import { preferPlayerWithPhoto } from "./photos";
import type { SocialTemplateId } from "./types";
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

const diagnosticStore = new AsyncLocalStorage<Record<string, string>>();

function skip(template: SocialTemplateId, date: string | null, reason: string): void {
  const store = diagnosticStore.getStore();
  if (store) store[template] = store[template] ? store[template] + "; " + reason : reason;
  console.info("[social] " + template + " skipped" + (date ? " (" + date + ")" : "") + ": " + reason);
}

function errorText(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as Error & { code?: string }).code;
    return error.message + (code ? " (code " + code + ")" : "");
  }
  return String(error);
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
  } catch (error) {
    console.error("[social] reading posted rows failed (" + date + "): " + errorText(error));
    // Fail closed: without posting history, deduplication could allow duplicate posts.
    throw error;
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
  type Row = {
    id: string; name: string; short_name: string; change_pct: string | number;
    price: string | number; target_price: string | number | null;
    model_gap: string | number; volume: string | number; cap_count: string | number;
  };
  const source = isToday
    ? "select p.id, p.name, p.short_name, p.change_pct, p.current_price as price, p.target_price from players p where " +
      PLAYER_FILTER + " and p.league_id = any($1::int[])"
    : "select p.id, p.name, p.short_name, h.change_pct, h.price, p.target_price from price_history h join players p on p.id = h.player_id where h.price_date = $3::date and " +
      PLAYER_FILTER + " and p.league_id = any($1::int[]) and h.origin <> 'reset'";
  const load = async (direction: "up" | "down"): Promise<MoverFact[]> => {
    const condition = direction === "up" ? "change_pct > 0" : "change_pct < 0";
    const order = direction === "up" ? "desc" : "asc";
    const rows = await sql<Row>(
      `with src as (${source}),
       vol as (
         select t.player_id, sum(t.total) as volume
         from trades t
         join users u on u.id = t.user_id
         where (u.is_house = false or u.is_bot = true) and t.created_at >= now() - interval '7 days'
         group by t.player_id
       ),
       ranked as (
         select src.*,
                coalesce(abs(src.target_price - src.price) / nullif(src.price, 0), 0) as model_gap,
                coalesce(vol.volume, 0) as volume,
                count(*) filter (where abs(src.change_pct) >= $2::numeric - 0.005) over () as cap_count
         from src
         left join vol on vol.player_id = src.id
         where ${condition}
       )
       select id, name, short_name, change_pct, price, target_price, model_gap, volume, cap_count
       from ranked
       order by change_pct ${order}, model_gap desc, volume desc, id asc
       limit 3`,
      isToday ? [leagues, MODEL_META.dailyMoveCapPct] : [leagues, MODEL_META.dailyMoveCapPct, date],
    );
    return rows.map((row) => {
      const changePct = asNumber(row.change_pct);
      return {
        playerId: row.id,
        name: decodeNameEntities(row.name),
        shortName: decodeNameEntities(row.short_name),
        changePct,
        price: asNumber(row.price),
        priceDate: date,
        atDailyCap: Math.abs(changePct) >= MODEL_META.dailyMoveCapPct - 0.005,
        dailyCapPct: MODEL_META.dailyMoveCapPct,
        capCount: asNumber(row.cap_count),
        targetPrice: row.target_price == null ? null : asNumber(row.target_price),
        modelGapPct: Math.round(asNumber(row.model_gap) * 10000) / 100,
        volume7d: asNumber(row.volume),
      };
    });
  };
  const risers = await load("up");
  const fallers = await load("down");
  if (risers.length < 3 || fallers.length < 3) {
    skip("daily_movers", date, "need 3 risers and 3 fallers; found " + risers.length + " and " + fallers.length);
    return null;
  }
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

  const candidates: FormFact[] = [];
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
    candidates.push(fact);
  }
  candidates.sort((a, b) => b.avgRating - a.avgRating || b.minutes - a.minutes);
  return preferPlayerWithPhoto(candidates, (fact) => fact.playerId);
}

export async function loadCardSparkline(playerId: string, date: string): Promise<number[]> {
  const from = shiftIsoDate(date, -30);
  const [live, recon] = await Promise.all([
    sql<{ price_date: string | Date; price: string | number; origin: string; factors: unknown }>(
      "select price_date, price, origin, factors from price_history where player_id = $1 and price_date <= $2::date order by price_date",
      [playerId, date],
    ),
    sql<{ price_date: string | Date; price: string | number }>(
      "select price_date, price from price_reconstruction where player_id = $1 and price_date >= $2::date and price_date <= $3::date order by price_date",
      [playerId, from, date],
    ),
  ]);
  const merged = mergeQuoteHistory(
    live.map((row) => ({ date: isoDate(row.price_date) ?? "", price: asNumber(row.price), origin: row.origin, factors: row.factors })),
    recon.map((row) => ({ date: isoDate(row.price_date) ?? "", price: asNumber(row.price), origin: RECONSTRUCTION_ORIGIN })),
  );
  return merged.filter((point) => point.date >= from && point.date <= date && point.price > 0).map((point) => point.price);
}

async function boughtFact(date: string): Promise<BoughtFact | null> {
  const leagues = visibleLeagueIds();
  const launchRows = await sql<{ launch: string | Date | null }>(
    "select min(price_date) as launch from price_history where origin in ('daily', 'reset') and price > 0 and price_date <= $1::date",
    [date],
  );
  const launch = isoDate(launchRows[0]?.launch ?? null);
  if (!launch) {
    skip("if_you_bought", date, "no live post-launch price history");
    return null;
  }
  const target = shiftIsoDate(date, -30);
  const sinceLaunch = launch > target;
  const windowStart = sinceLaunch ? launch : target;

  // Only published live prices are read here; pre-launch reconstruction is never used.
  const rows = await sql<{
    id: string; name: string; short_name: string;
    from_date: string | Date; to_date: string | Date;
    from_price: string | number; to_price: string | number;
  }>(
    `with ends as (
       select distinct on (h.player_id) h.player_id, h.price_date as to_date, h.price as to_price
       from price_history h
       where h.price_date <= $1::date and h.price_date >= $2::date and h.price > 0
       order by h.player_id, h.price_date desc
     ),
     resets as (
       select h.player_id, max(h.price_date) as reset_date
       from price_history h
       where h.price_date >= $2::date and h.price_date <= $1::date
         and (h.origin = 'reset' or (jsonb_typeof(h.factors) = 'object' and h.factors ? 'reset'))
       group by h.player_id
     ),
     starts as (
       select distinct on (h.player_id) h.player_id, h.price_date as from_date, h.price as from_price
       from price_history h
       left join resets r on r.player_id = h.player_id
       where h.price_date >= $2::date and h.price_date <= $1::date
         and h.price_date >= coalesce(r.reset_date, $2::date)
         and h.price > 0
       order by h.player_id, h.price_date asc
     )
     select p.id, p.name, p.short_name, st.from_date, e.to_date, st.from_price, e.to_price
     from players p
     join ends e on e.player_id = p.id
     join starts st on st.player_id = p.id
     where ${PLAYER_FILTER}
       and p.league_id = any($3::int[])
       and st.from_date < e.to_date
       and st.from_price >= 1 and e.to_price >= 1
       and (e.to_price - st.from_price) / st.from_price * 100 >= 1
       and (e.to_price - st.from_price) / st.from_price * 100 <= 150
     order by (e.to_price - st.from_price) / st.from_price desc, p.id asc
     limit 10`,
    [date, windowStart, leagues],
  );
  if (rows.length === 0) {
    skip("if_you_bought", date, "no live window from " + windowStart + " with prices >= €1M and a gain between 1% and 150%");
    return null;
  }
  const row = await preferPlayerWithPhoto(rows, (item) => item.id);
  if (!row) return null;
  const fromDate = isoDate(row.from_date)!;
  const toDate = isoDate(row.to_date)!;
  const fromPrice = asNumber(row.from_price);
  const toPrice = asNumber(row.to_price);
  return {
    playerId: row.id,
    name: decodeNameEntities(row.name),
    shortName: decodeNameEntities(row.short_name),
    fromDate,
    toDate,
    fromPrice,
    toPrice,
    changePct: pctChange(fromPrice, toPrice),
    includesReconstruction: false,
    liveWindow: fromDate === launch ? "since_launch" : fromDate === windowStart ? "30d" : "since_date",
    launchDate: launch,
  };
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
     limit 15`,
    [leagues],
  );
  const candidates: WonderkidFact[] = [];
  for (const row of rows) {
    if (!isValidPlayerAge(row.age) || row.age > 21) continue;
    const target = asNumber(row.target_price);
    const price = asNumber(row.current_price);
    if (!(target > price) || !(price > 0)) continue;
    const asOf = isoDate(row.price_updated_at) ?? date;
    candidates.push({
      playerId: row.id,
      name: decodeNameEntities(row.name),
      shortName: decodeNameEntities(row.short_name),
      age: row.age,
      minutes: row.season_minutes,
      price,
      targetPrice: target,
      asOf,
    });
  }
  return preferPlayerWithPhoto(candidates, (fact) => fact.playerId);
}

async function postMatchFacts(date: string, isToday: boolean, now = new Date()): Promise<PostMatchFact[] | null> {
  const cutoff = isToday ? now : jerusalemDayBounds(date).end;
  const from = new Date(cutoff.getTime() - 36 * 3600_000);
  const rows = await sql<{
    player_id: string; name: string; short_name: string;
    rating: string | number; minutes: number; goals: number; assists: number;
    api_fixture_id: number; match_day: string | Date; fixture_label: string;
    home_team_name: string; away_team_name: string;
    home_goals: number | null; away_goals: number | null;
    from_price: string | number | null; from_date: string | Date | null;
    price: string | number | null;
  }>(
    `with recent as (
       select f.api_fixture_id, coalesce((f.kickoff_at at time zone 'Asia/Jerusalem')::date, f.match_date, s.match_date) as match_day,
              f.kickoff_at, f.home_team_name, f.away_team_name, f.home_goals, f.away_goals,
              s.player_id, s.api_player_id, s.rating, s.minutes, s.goals, s.assists, s.fixture_label
       from fixtures f
       join player_match_stats s on s.api_fixture_id = f.api_fixture_id
       where f.status in ('FT', 'AET', 'PEN')
         and s.played = true
         and s.rating is not null and s.rating > 0
         and s.minutes > 0
         and (
           (f.kickoff_at is not null and f.kickoff_at <= $2::timestamptz
             and f.kickoff_at + interval '2 hours' >= $1::timestamptz)
           or
           (f.kickoff_at is null and coalesce(f.players_fetched_at,
               f.match_date::timestamp at time zone 'Asia/Jerusalem') between $1::timestamptz and $2::timestamptz)
         )
     ),
     matched as (
       select distinct on (p.id)
              p.id as player_id, p.name, p.short_name, p.current_price,
              r.rating, r.minutes, r.goals, r.assists, r.api_fixture_id, r.match_day,
              r.fixture_label, r.home_team_name, r.away_team_name, r.home_goals, r.away_goals
       from recent r
       join players p on p.id = coalesce(
         (select coalesce(d.merged_into, d.id) from players d where d.id = r.player_id),
         (select a.id from players a where a.api_player_id = r.api_player_id)
       )
       where ${PLAYER_FILTER} and p.league_id = any($4::int[])
       order by p.id, r.kickoff_at desc nulls last, r.match_day desc, r.api_fixture_id desc
     ),
     prices as (
       select m.id,
              case when $5::boolean then m.current_price else (
                select h.price from price_history h
                where h.player_id = m.id and h.price_date <= $3::date and h.price > 0
                order by h.price_date desc limit 1
              ) end as price,
              coalesce(prev.price, first_live.price) as from_price,
              coalesce(prev.price_date, first_live.price_date) as from_date,
              m.match_day
       from (select player_id as id, current_price, match_day from matched) m
       left join lateral (
         select h.price, h.price_date
         from price_history h
         where h.player_id = m.id and h.price_date < m.match_day and h.price > 0
           and h.origin in ('daily', 'reset')
         order by h.price_date desc limit 1
       ) prev on true
       left join lateral (
         select h.price, h.price_date
         from price_history h
         where h.player_id = m.id and h.price_date >= m.match_day and h.price_date <= $3::date
           and h.price > 0 and h.origin in ('daily', 'reset')
         order by h.price_date asc limit 1
       ) first_live on true
     )
     select m.player_id, m.name, m.short_name, m.rating, m.minutes, m.goals, m.assists,
            m.api_fixture_id, m.match_day, m.fixture_label, m.home_team_name, m.away_team_name,
            m.home_goals, m.away_goals, pr.from_price, pr.from_date, pr.price
     from matched m
     join prices pr on pr.id = m.player_id
     where pr.from_price > 0 and pr.price > 0
       and pr.from_date <= $3::date
       and not exists (
         select 1 from price_history x
         where x.player_id = m.player_id and x.price_date > pr.from_date and x.price_date <= $3::date
           and (x.origin = 'reset' or (jsonb_typeof(x.factors) = 'object' and x.factors ? 'reset'))
       )
     order by (pr.from_price >= 1 and pr.price >= 1) desc,
              abs((pr.price - pr.from_price) / pr.from_price) desc,
              m.rating desc, m.minutes desc, m.player_id asc
     limit 20`,
    [from.toISOString(), cutoff.toISOString(), date, visibleLeagueIds(), isToday],
  );
  if (rows.length === 0) {
    skip("post_match", date, "no rated per-fixture player stats from finished matches in the last 36h with comparable live prices");
    return null;
  }
  const facts: PostMatchFact[] = rows.map((row) => {
    const fromPrice = asNumber(row.from_price);
    const price = asNumber(row.price);
    const score = row.home_goals != null && row.away_goals != null
      ? decodeNameEntities(row.home_team_name) + " " + row.home_goals + "–" + row.away_goals + " " + decodeNameEntities(row.away_team_name)
      : decodeNameEntities(row.fixture_label);
    return {
      playerId: row.player_id,
      name: decodeNameEntities(row.name),
      shortName: decodeNameEntities(row.short_name),
      changePct: pctChange(fromPrice, price),
      rating: asNumber(row.rating),
      minutes: asNumber(row.minutes),
      matchDate: isoDate(row.match_day) ?? date,
      fixtureLabel: score,
      price,
      fixtureId: row.api_fixture_id,
      goals: asNumber(row.goals),
      assists: asNumber(row.assists),
      fromPrice,
      fromDate: isoDate(row.from_date) ?? date,
    };
  });
  const chosen = await preferPlayerWithPhoto(facts, (fact) => fact.playerId);
  if (!chosen) return null;
  return [chosen, ...facts.filter((fact) => fact !== chosen)];
}

async function leaderboardFact(date: string): Promise<LeaderboardFact | null> {
  const bounds = jerusalemDayBounds(date);
  const monday = jerusalemWeekday(date) === 1;
  type Season = { id: string | number; period_key: string; status: string; starts_at: string | Date; ends_at: string | Date };
  // On Monday, report the week that just ended; on other days, the current weekly season.
  const seasons = await sql<Season>(
    `select id, period_key, status, starts_at, ends_at
     from seasons
     where kind = 'weekly'
       and starts_at < $2::timestamptz
       and ends_at > $1::timestamptz - case when $3::boolean then interval '1 hour' else interval '0 hours' end
     order by case when $3::boolean and ends_at <= $1::timestamptz then 0 else 1 end, starts_at desc`,
    [bounds.start.toISOString(), bounds.end.toISOString(), monday],
  );
  if (seasons.length === 0) {
    skip("weekly_leaderboard", date, "no weekly season exists for this date");
    return null;
  }
  for (const season of seasons.slice(0, monday ? 2 : 1)) {
    const closed = season.status === "closed";
    const humans = await sql<{
      nickname: string; display_name: string | null; return_pct: string | number; trades: string | number; human_count: string | number;
    }>(
      `select u.nickname, u.display_name,
              case when s.status = 'closed' then coalesce(e.end_return_pct, e.live_return_pct) else e.live_return_pct end as return_pct,
              t.trades,
              count(*) over () as human_count
       from seasons s
       join season_entries e on e.season_id = s.id
       join users u on u.id = e.user_id
       join lateral (
         select count(*)::int as trades
         from trades tr
         where tr.user_id = u.id
           and tr.created_at >= s.starts_at
           and tr.created_at < least(s.ends_at, $2::timestamptz)
       ) t on t.trades > 0
       where s.id = $1
         and u.deleted_at is null
         and u.is_bot = false
         and u.is_house = false
       order by return_pct desc, e.user_id asc
       limit 3`,
      [asNumber(season.id), bounds.end.toISOString()],
    );
    if (humans.length >= 3) {
      return {
        seasonId: asNumber(season.id),
        periodKey: season.period_key,
        closed,
        rows: humans.map((row, index) => ({
          rank: index + 1,
          nickname: decodeNameEntities(row.nickname),
          displayName: decodeNameEntities(row.display_name ?? row.nickname),
          isBot: false,
          returnPct: asNumber(row.return_pct),
        })),
      };
    }
      skip("weekly_leaderboard", date, "season " + season.period_key + " has " + humans.length + " human trader(s) with trades; need at least 3 (bots excluded)");
  }
  return null;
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
     limit 10`,
    [leagues],
  );
  const row = await preferPlayerWithPhoto(rows, (item) => item.id);
  if (!row) return null;
  return {
    playerId: row.id,
    name: decodeNameEntities(row.name),
    shortName: decodeNameEntities(row.short_name),
    volume7d: asNumber(row.traded_volume_7d),
    isMostTraded: row.id === rows[0]!.id,
    price: asNumber(row.current_price),
    changePct: asNumber(row.change_pct),
  };
}

async function milestoneFact(): Promise<MilestoneFact | null> {
  const leagues = visibleLeagueIds();
  const rows = await sql<{
    id: string; name: string; short_name: string;
    holders: string | number; bot_holders: string | number; current_price: string | number;
  }>(
    `select p.id, p.name, p.short_name, count(distinct h.user_id)::int as holders,
            count(distinct h.user_id) filter (where u.is_bot)::int as bot_holders,
            p.current_price
     from holdings h
     join users u on u.id = h.user_id
     join players held on held.id = h.player_id
     join players p on p.id = coalesce(held.merged_into, held.id)
     where u.deleted_at is null
       and (u.is_house = false or u.is_bot = true)
       and h.shares > 0
       and ${PLAYER_FILTER}
       and p.league_id = any($1::int[])
     group by p.id
     order by count(distinct h.user_id) desc, sum(h.shares) desc, p.current_price desc, p.id asc
     limit 10`,
    [leagues],
  );
  const row = await preferPlayerWithPhoto(rows, (item) => item.id);
  if (!row) return null;
  return {
    playerId: row.id,
    name: decodeNameEntities(row.name),
    shortName: decodeNameEntities(row.short_name),
    holders: asNumber(row.holders),
    botHolders: asNumber(row.bot_holders),
    isMostHeld: asNumber(row.holders) === asNumber(rows[0]!.holders),
    price: asNumber(row.current_price),
  };
}

async function marketStatFact(date: string): Promise<MarketStatFact | null> {
  const { start, end } = jerusalemDayBounds(date);
  const rows = await sql<{ cnt: string | number; bot_cnt: string | number; players: string | number }>(
    `select count(*)::int as cnt,
            count(*) filter (where u.is_bot)::int as bot_cnt,
            count(distinct t.player_id)::int as players
     from trades t
     join users u on u.id = t.user_id
     where t.created_at >= $1
       and t.created_at < $2
       and u.deleted_at is null
       and (u.is_house = false or u.is_bot = true)`,
    [start.toISOString(), end.toISOString()],
  );
  const tradesToday = asNumber(rows[0]?.cnt ?? 0);
  if (!(tradesToday > 0)) {
    skip("market_stat", date, "no trades recorded on this day");
    return null;
  }
  return {
    tradesToday,
    botTrades: asNumber(rows[0]?.bot_cnt ?? 0),
    playersTraded: asNumber(rows[0]?.players ?? 0),
    date,
  };
}

export async function loadSocialFacts(date: string, now = new Date()): Promise<SocialFacts> {
  const diagnostics: Record<string, string> = {};
  return diagnosticStore.run(diagnostics, () => loadSocialFactsInContext(date, now, diagnostics));
}

async function loadSocialFactsInContext(
  date: string,
  now: Date,
  diagnostics: Record<string, string>,
): Promise<SocialFacts> {
  const isToday = date === todayJerusalem(now);
  const dataAsOf = now.toISOString();

  async function load<T>(template: SocialTemplateId, fn: (() => Promise<T | null>) | null): Promise<T | null> {
    if (!fn) {
      skip(template, date, "uses current snapshot data, available for today only");
      return null;
    }
    try {
      const value = await fn();
      if (value == null || (Array.isArray(value) && value.length === 0)) {
        if (!diagnostics[template]) skip(template, date, "no eligible data");
        return null;
      }
      delete diagnostics[template];
      return value;
    } catch (error) {
      const message = errorText(error);
      diagnostics[template] = "query failed: " + message;
      console.error("[social] " + template + " failed (" + date + "): " + message);
      return null;
    }
  }

  // Run sequentially to keep database connections and photo memory low.
  const movers = await load("daily_movers", () => moversForDate(date, isToday));
  const inForm = await load("in_form", isToday ? () => inFormFact() : null);
  const bought = await load("if_you_bought", () => boughtFact(date));
  const wonderkid = await load("wonderkid", isToday ? () => wonderkidFact(date) : null);
  const postMatch = await load("post_match", () => postMatchFacts(date, isToday, now));
  const leaderboard = await load("weekly_leaderboard", () => leaderboardFact(date));
  const poll = await load("poll_buy_sell", isToday ? () => pollFact() : null);
  const milestone = await load("milestone", isToday ? () => milestoneFact() : null);
  const marketStat = await load("market_stat", () => marketStatFact(date));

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
    diagnostics,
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

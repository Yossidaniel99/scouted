import { asNumber, sql } from "./db";
import { visibleLeagues, type PositionGroup } from "./club-meta";
import { extraLeaguesEnabled } from "./extra-leagues-flag";
import { FORM_RANK_MIN_GAMES, FORM_RANK_MIN_MINUTES } from "./form-rank";
import { formatPlayMoney, formatPct } from "./format";
import { isValidPlayerAge } from "./player-age";
import {
  canAddPlayer,
  maxBuyCoinsUnderCap,
  openSlotFor,
  slotLabel,
} from "./lineup";
import { loadSquadHoldings, readUserFormation } from "./lineup-store";
import { MIN_ORDER_COINS, roundCash } from "./trade-math";

export const YOUNG_MODEL_MAX_AGE = 21;
export const YOUNG_MODEL_MIN_MINUTES = 180;
export const RECOMMENDATION_LIMIT = 8;
export const FIT_POOL_PER_POSITION = 16;

export type RecommendationSection = "in_form" | "risers" | "young_model" | "fits_xi";

export type RecommendationCard = {
  section: RecommendationSection;
  rank: number;
  playerId: string;
  name: string;
  shortName: string;
  club: string;
  position: string;
  age: number | null;
  price: number;
  reason: string;
};

export type RecommendationBoard = {
  basedOnData: true;
  computedAt: string | null;
  inForm: RecommendationCard[];
  risers: RecommendationCard[];
  youngModel: RecommendationCard[];
  fitsXi: RecommendationCard[];
};

function isoDate(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value);
  return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : null;
}

function shortDate(value: string | null): string | null {
  if (!value) return null;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

function visibleIds(): number[] {
  return visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
}

export async function rebuildRecommendations(): Promise<number> {
  const started = Date.now();
  const leagues = visibleIds();
  const inForm = await sql<{
    id: string;
    recent_avg_rating: string | number;
    recent_games_count: number;
    recent_minutes: number | null;
    api_player_id: number | null;
  }>(
    `select id, recent_avg_rating, recent_games_count, recent_minutes, api_player_id
     from players
     where active = true
       and price_valued = true
       and rebase_pending = false
       and merged_into is null
       and league_id = any($1::int[])
       and recent_avg_rating is not null
       and form_rank_ok = true
       and recent_games_count >= $2
       and coalesce(recent_minutes, 0) >= $3
     order by recent_avg_rating desc, recent_minutes desc, current_price desc
     limit $4`,
    [leagues, FORM_RANK_MIN_GAMES, FORM_RANK_MIN_MINUTES, RECOMMENDATION_LIMIT],
  );

  const risers = await sql<{
    id: string;
    week_change_pct: string | number;
    current_price: string | number;
  }>(
    `select id, week_change_pct, current_price
     from players
     where active = true
       and price_valued = true
       and rebase_pending = false
       and merged_into is null
       and league_id = any($1::int[])
       and week_change_pct > 0
     order by week_change_pct desc, current_price desc
     limit $2`,
    [leagues, RECOMMENDATION_LIMIT],
  );

  const young = await sql<{
    id: string;
    age: number;
    current_price: string | number;
    target_price: string | number;
    season_minutes: number;
  }>(
    `select id, age, current_price, target_price, season_minutes
     from players
     where active = true
       and price_valued = true
       and rebase_pending = false
       and merged_into is null
       and league_id = any($1::int[])
       and age between 15 and $2
       and target_price is not null
       and target_price > current_price
       and season_minutes >= $3
     order by ((target_price - current_price) / current_price) desc, season_minutes desc
     limit $4`,
    [leagues, YOUNG_MODEL_MAX_AGE, YOUNG_MODEL_MIN_MINUTES, RECOMMENDATION_LIMIT],
  );

  const formReasons = new Map<string, { reason: string; asOf: string | null }>();
  for (const row of inForm) {
    const matches = row.api_player_id
      ? await sql<{ match_date: string | Date; minutes: number | null; rating: string | number | null }>(
          `select match_date, minutes, rating
           from player_match_stats
           where api_player_id = $1 and played = true
           order by match_date desc, api_fixture_id desc
           limit 5`,
          [row.api_player_id],
        )
      : [];
    const dates = matches.map((match) => isoDate(match.match_date)).filter((value): value is string => Boolean(value));
    const newest = dates[0] ?? null;
    const oldest = dates[dates.length - 1] ?? null;
    const range =
      oldest && newest
        ? oldest === newest
          ? ` on ${shortDate(newest)}`
          : ` from ${shortDate(oldest)} to ${shortDate(newest)}`
        : "";
    formReasons.set(row.id, {
      asOf: newest,
      reason: `Avg rating ${asNumber(row.recent_avg_rating).toFixed(2)} across ${row.recent_games_count} of last 5 matches, ${asNumber(row.recent_minutes ?? 0)} min${range}.`,
    });
  }

  const riserReasons = new Map<string, { reason: string; asOf: string | null }>();
  for (const row of risers) {
    const history = await sql<{ price_date: string | Date; price: string | number }>(
      `select price_date, price
       from price_history
       where player_id = $1
       order by price_date desc
       limit 8`,
      [row.id],
    );
    const latest = history[0];
    const week = history[7] ?? history[history.length - 1];
    const latestDate = isoDate(latest?.price_date);
    const weekDate = isoDate(week?.price_date);
    const range =
      weekDate && latestDate
        ? ` from ${shortDate(weekDate)} to ${shortDate(latestDate)}`
        : latestDate
          ? ` as of ${shortDate(latestDate)}`
          : "";
    riserReasons.set(row.id, {
      asOf: latestDate,
      reason: `${formatPct(asNumber(row.week_change_pct))} over 7 days${range}. Price ${formatPlayMoney(asNumber(row.current_price))}.`,
    });
  }

  await sql("delete from recommendation_rows");
  let written = 0;
  for (const [index, row] of inForm.entries()) {
    const meta = formReasons.get(row.id);
    await sql(
      `insert into recommendation_rows (section, rank, player_id, reason, as_of)
       values ('in_form', $1, $2, $3, $4::date)`,
      [index + 1, row.id, meta?.reason ?? "Recent form sample from stored match data.", meta?.asOf ?? null],
    );
    written += 1;
  }
  for (const [index, row] of risers.entries()) {
    const meta = riserReasons.get(row.id);
    await sql(
      `insert into recommendation_rows (section, rank, player_id, reason, as_of)
       values ('risers', $1, $2, $3, $4::date)`,
      [index + 1, row.id, meta?.reason ?? "7-day price change from stored history.", meta?.asOf ?? null],
    );
    written += 1;
  }
  for (const [index, row] of young.entries()) {
    if (!isValidPlayerAge(row.age)) continue;
    const reason = `Age ${row.age} · model target ${formatPlayMoney(asNumber(row.target_price))} vs price ${formatPlayMoney(asNumber(row.current_price))} · ${row.season_minutes} min this season.`;
    await sql(
      `insert into recommendation_rows (section, rank, player_id, reason, as_of)
       values ('young_model', $1, $2, $3, current_date)`,
      [index + 1, row.id, reason],
    );
    written += 1;
  }

  await sql("delete from recommendation_fit_pool");
  const pool = await sql<{
    id: string;
    position_group: PositionGroup;
    current_price: string | number;
    short_name: string;
    name: string;
    club: string;
    age: number | null;
  }>(
    `select id, position_group, current_price, short_name, name, club, age
     from players
     where active = true
       and price_valued = true
       and rebase_pending = false
       and merged_into is null
       and league_id = any($1::int[])
     order by position_group asc,
              form_rank_ok desc,
              recent_avg_rating desc nulls last,
              case when target_price > current_price then (target_price - current_price) / current_price else 0 end desc,
              current_price desc`,
    [leagues],
  );
  const perPosition = new Map<PositionGroup, number>();
  for (const row of pool) {
    const next = (perPosition.get(row.position_group) ?? 0) + 1;
    if (next > FIT_POOL_PER_POSITION) continue;
    perPosition.set(row.position_group, next);
    await sql(
      `insert into recommendation_fit_pool (
         player_id, position_group, current_price, short_name, name, club, age, rank_in_position
       ) values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        row.id,
        row.position_group,
        asNumber(row.current_price),
        row.short_name,
        row.name,
        row.club,
        row.age,
        next,
      ],
    );
  }

  await sql(
    `insert into recommendation_meta (key, value, updated_at)
     values ('built_at', $1, now())
     on conflict (key) do update set value = excluded.value, updated_at = now()`,
    [new Date().toISOString()],
  );
  console.log(`[recs] rebuilt ${written} rows in ${Date.now() - started}ms`);
  return written;
}

async function readSection(section: Exclude<RecommendationSection, "fits_xi">): Promise<RecommendationCard[]> {
  const rows = await sql<{
    rank: number;
    player_id: string;
    reason: string;
    name: string;
    short_name: string;
    club: string;
    position: string;
    age: number | null;
    current_price: string | number;
  }>(
    `select r.rank, r.player_id, r.reason, p.name, p.short_name, p.club, p.position, p.age, p.current_price
     from recommendation_rows r
     join players p on p.id = r.player_id
     where r.section = $1
     order by r.rank asc`,
    [section],
  );
  return rows.map((row) => ({
    section,
    rank: row.rank,
    playerId: row.player_id,
    name: row.name,
    shortName: row.short_name,
    club: row.club,
    position: row.position,
    age: isValidPlayerAge(row.age) ? row.age : null,
    price: asNumber(row.current_price),
    reason: row.reason,
  }));
}

export async function readFitsXi(userId: number): Promise<RecommendationCard[]> {
  const [formation, holdings, cashRows, pool] = await Promise.all([
    readUserFormation(userId),
    loadSquadHoldings(userId),
    sql<{ cash: string | number }>("select cash from users where id = $1", [userId]),
    sql<{
      player_id: string;
      position_group: PositionGroup;
      current_price: string | number;
      short_name: string;
      name: string;
      club: string;
      age: number | null;
    }>("select * from recommendation_fit_pool order by rank_in_position asc, current_price desc"),
  ]);
  const cash = asNumber(cashRows[0]?.cash ?? 0);
  const holdingsValue = roundCash(holdings.reduce((sum, row) => sum + row.value, 0));
  const totalValue = roundCash(cash + holdingsValue);
  const held = new Set(holdings.map((row) => row.playerId));
  const cards: RecommendationCard[] = [];
  for (const row of pool) {
    if (held.has(row.player_id)) continue;
    const slot = openSlotFor(holdings, formation, row.position_group);
    if (!slot) continue;
    const allowed = canAddPlayer(holdings, formation, row.player_id, row.position_group);
    if (!allowed.ok) continue;
    const maxCoins = maxBuyCoinsUnderCap({ cash, totalValue, currentPlayerValue: 0 });
    if (maxCoins + 1e-9 < MIN_ORDER_COINS) continue;
    const price = asNumber(row.current_price);
    cards.push({
      section: "fits_xi",
      rank: cards.length + 1,
      playerId: row.player_id,
      name: row.name,
      shortName: row.short_name,
      club: row.club,
      position: row.position_group,
      age: isValidPlayerAge(row.age) ? row.age : null,
      price,
      reason: `Open ${slotLabel(row.position_group)} ${slot} · cash ${formatPlayMoney(cash)} · 20% cap room ${formatPlayMoney(maxCoins)}.`,
    });
    if (cards.length >= RECOMMENDATION_LIMIT) break;
  }
  return cards;
}

export async function readRecommendationBoard(userId?: number | null): Promise<RecommendationBoard> {
  const [inForm, risers, youngModel, meta, fitsXi] = await Promise.all([
    readSection("in_form").catch(() => []),
    readSection("risers").catch(() => []),
    readSection("young_model").catch(() => []),
    sql<{ value: string }>("select value from recommendation_meta where key = 'built_at'").catch(() => []),
    userId ? readFitsXi(userId).catch(() => []) : Promise.resolve([]),
  ]);
  return {
    basedOnData: true,
    computedAt: meta[0]?.value ?? null,
    inForm,
    risers,
    youngModel,
    fitsXi,
  };
}

export function scheduleRecommendationsRefresh(reason: string): void {
  if (process.env.NEXT_PHASE === "phase-production-build") return;
  if (process.env.NODE_ENV === "test" || process.env.PGLITE_MEMORY === "1") return;
  setTimeout(() => {
    void rebuildRecommendations().catch((error: unknown) => {
      console.error(
        `[recs] rebuild failed (${reason}): ${error instanceof Error ? error.message : "unknown error"}`,
      );
    });
  }, 200).unref?.();
}

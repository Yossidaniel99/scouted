import { asNumber, sql, withTransaction } from "./db";
import { visibleLeagues, type PositionGroup } from "./club-meta";
import { extraLeaguesEnabled } from "./extra-leagues-flag";
import { FORM_RANK_MIN_GAMES, FORM_RANK_MIN_MINUTES } from "./form-rank";
import { formatPlayMoney, formatPct } from "./format";
import { isValidPlayerAge } from "./player-age";
import { injuryAvailabilityLabel } from "./injury-label";
import { dayKeyInZone } from "./day-key";
import {
  canAddPlayer,
  maxBuyCoinsUnderCap,
  openSlotFor,
  slotLabel,
} from "./lineup";
import { loadSquadHoldings, readUserFormation } from "./lineup-store";
import { MIN_ORDER_COINS, roundCash } from "./trade-math";
import {
  isReconstructionPoint,
  isResetPoint,
  mergeQuoteHistory,
  type QuoteHistoryPoint,
} from "./quote-change";

export const YOUNG_MODEL_MAX_AGE = 21;
export const YOUNG_MODEL_MIN_MINUTES = 180;
export const RECOMMENDATION_LIMIT = 8;
export const FIT_POOL_PER_POSITION = 16;
export const RISER_MIN_HISTORY_DAYS = 2;
export const RISER_MAX_HISTORY_POINTS = 8;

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
  availability: string | null;
};

export type RecommendationBoard = {
  basedOnData: true;
  computedAt: string | null;
  inForm: RecommendationCard[];
  risers: RecommendationCard[];
  youngModel: RecommendationCard[];
  fitsXi: RecommendationCard[];
};

type PendingRow = {
  section: Exclude<RecommendationSection, "fits_xi">;
  rank: number;
  playerId: string;
  reason: string;
  asOf: string | null;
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

function inclusiveDays(from: string, to: string): number {
  const start = Date.parse(`${from}T00:00:00Z`);
  const end = Date.parse(`${to}T00:00:00Z`);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return 0;
  return Math.round((end - start) / 86400000) + 1;
}

function visibleIds(): number[] {
  return visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
}

function logReadError(scope: string, error: unknown): void {
  console.error(
    `[recs] ${scope} failed: ${error instanceof Error ? error.message : "unknown error"}`,
  );
}

export function riserWindowFromHistory(points: QuoteHistoryPoint[]): {
  changePct: number;
  fromDate: string;
  toDate: string;
  days: number;
  price: number;
} | null {
  const usable = points.filter((point) => point.price > 0);
  if (usable.length < RISER_MIN_HISTORY_DAYS) return null;
  const live = usable.filter((point) => !isReconstructionPoint(point));
  const recon = usable.filter((point) => isReconstructionPoint(point));
  const merged = mergeQuoteHistory(live, recon);
  let resetIdx = -1;
  for (let i = merged.length - 1; i >= 0; i -= 1) {
    if (isResetPoint(merged[i]!)) {
      resetIdx = i;
      break;
    }
  }
  // Reconstructed days are already on the current model, so a 7-day window may
  // include them. A reset with no reconstruction still starts the window.
  const source =
    recon.length > 0
      ? merged.filter((point) => !isResetPoint(point) || point.date === merged[merged.length - 1]?.date)
      : resetIdx >= 0
        ? merged.slice(resetIdx)
        : merged;
  const window = source.slice(-RISER_MAX_HISTORY_POINTS);
  if (window.length < RISER_MIN_HISTORY_DAYS) return null;
  const first = window[0]!;
  const last = window[window.length - 1]!;
  if (!(first.price > 0) || last.price <= first.price) return null;
  const days = inclusiveDays(first.date, last.date);
  if (days < RISER_MIN_HISTORY_DAYS) return null;
  return {
    changePct: Math.round(((last.price - first.price) / first.price) * 10000) / 100,
    fromDate: first.date,
    toDate: last.date,
    days,
    price: last.price,
  };
}

export async function rebuildRecommendations(): Promise<number> {
  const { withBackgroundJob } = await import("./job-lock");
  const result = await withBackgroundJob("recs", () => rebuildRecommendationsUnlocked());
  return result.value ?? 0;
}

async function rebuildRecommendationsUnlocked(): Promise<number> {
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
       and injured = false
       and league_id = any($1::int[])
       and recent_avg_rating is not null
       and form_rank_ok = true
       and recent_games_count >= $2
       and coalesce(recent_minutes, 0) >= $3
     order by recent_avg_rating desc, recent_minutes desc, current_price desc
     limit $4`,
    [leagues, FORM_RANK_MIN_GAMES, FORM_RANK_MIN_MINUTES, RECOMMENDATION_LIMIT],
  );

  const { refreshHistoryChangeFields } = await import("./history-changes");
  await refreshHistoryChangeFields();

  const riserRows = await sql<{
    id: string;
    current_price: string | number;
    change_7d_pct: string | number | null;
    change_7d_from: string | Date | null;
    change_7d_to: string | Date | null;
    change_7d_days: number | null;
  }>(
    `select id, current_price, change_7d_pct, change_7d_from, change_7d_to, change_7d_days
     from players
     where active = true
       and price_valued = true
       and rebase_pending = false
       and merged_into is null
       and league_id = any($1::int[])
       and change_7d_pct is not null
       and change_7d_pct > 0
       and change_7d_from is not null
       and change_7d_to is not null
       and coalesce(change_7d_days, 0) >= $2
     order by change_7d_pct desc, id asc
     limit $3`,
    [leagues, RISER_MIN_HISTORY_DAYS, RECOMMENDATION_LIMIT],
  );

  const young = await sql<{
    id: string;
    age: number;
    current_price: string | number;
    target_price: string | number;
    season_minutes: number;
    price_updated_at: string | Date | null;
  }>(
    `select id, age, current_price, target_price, season_minutes, price_updated_at
     from players
     where active = true
       and price_valued = true
       and rebase_pending = false
       and merged_into is null
       and injured = false
       and league_id = any($1::int[])
       and age between 15 and $2
       and target_price is not null
       and target_price > current_price
       and season_minutes >= $3
     order by ((target_price - current_price) / current_price) desc, season_minutes desc
     limit $4`,
    [leagues, YOUNG_MODEL_MAX_AGE, YOUNG_MODEL_MIN_MINUTES, RECOMMENDATION_LIMIT],
  );

  const pending: PendingRow[] = [];
  for (const [index, row] of inForm.entries()) {
    const matches = row.api_player_id
      ? await sql<{ match_date: string | Date }>(
          `select match_date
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
    pending.push({
      section: "in_form",
      rank: index + 1,
      playerId: row.id,
      asOf: newest,
      reason: `Avg rating ${asNumber(row.recent_avg_rating).toFixed(2)} across ${row.recent_games_count} of last 5 matches, ${asNumber(row.recent_minutes ?? 0)} min${range}.`,
    });
  }

  for (const [index, row] of riserRows.entries()) {
    const fromDate = isoDate(row.change_7d_from);
    const toDate = isoDate(row.change_7d_to);
    const changePct = asNumber(row.change_7d_pct);
    const days = row.change_7d_days ?? 0;
    pending.push({
      section: "risers",
      rank: index + 1,
      playerId: row.id,
      asOf: toDate,
      reason: `${formatPct(changePct)} over ${days} days, ${shortDate(fromDate)}–${shortDate(toDate)}. Price ${formatPlayMoney(asNumber(row.current_price))}.`,
    });
  }

  for (const [index, row] of young.entries()) {
    if (!isValidPlayerAge(row.age)) continue;
    let asOf: string | null = null;
    if (row.price_updated_at) {
      const updated = row.price_updated_at instanceof Date
        ? row.price_updated_at
        : new Date(row.price_updated_at);
      if (!Number.isNaN(updated.getTime())) asOf = dayKeyInZone(updated);
    }
    if (!asOf) {
      asOf = isoDate(row.price_updated_at);
    }
    const shownDate = shortDate(asOf);
    pending.push({
      section: "young_model",
      rank: index + 1,
      playerId: row.id,
      asOf,
      reason: `Age ${row.age} · model target ${formatPlayMoney(asNumber(row.target_price))} vs price ${formatPlayMoney(asNumber(row.current_price))} · ${row.season_minutes} min this season${shownDate ? ` · as of ${shownDate}` : ""}.`,
    });
  }

  await withTransaction(async (tx) => {
    // Serialize overlapping rebuilds so neither inserts over the other's rows.
    await tx.query("select pg_advisory_xact_lock(7272747)");
    await tx.query("delete from recommendation_rows");
    for (const row of pending) {
      await tx.query(
        `insert into recommendation_rows (section, rank, player_id, reason, as_of)
         values ($1, $2, $3, $4, $5::date)`,
        [row.section, row.rank, row.playerId, row.reason, row.asOf],
      );
    }
    await tx.query("delete from recommendation_fit_pool");
    await tx.query(
      `insert into recommendation_fit_pool (
         player_id, position_group, current_price, short_name, name, club, age, rank_in_position
       )
       select id, position_group, current_price, short_name, name, club, age, rn
       from (
         select
           id, position_group, current_price, short_name, name, club, age,
           row_number() over (
             partition by position_group
             order by form_rank_ok desc,
                      recent_avg_rating desc nulls last,
                      case when target_price > current_price
                           then (target_price - current_price) / current_price
                           else 0 end desc,
                      current_price desc
           ) as rn
         from players
         where active = true
           and price_valued = true
           and rebase_pending = false
           and merged_into is null
           and league_id = any($1::int[])
       ) ranked
       where rn <= $2`,
      [leagues, FIT_POOL_PER_POSITION],
    );
    await tx.query(
      `insert into recommendation_meta (key, value, updated_at)
       values ('built_at', $1, now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [new Date().toISOString()],
    );
  });

  console.log(`[recs] rebuilt ${pending.length} rows in ${Date.now() - started}ms`);
  return pending.length;
}

function availabilityFor(injured: boolean, reason: string | null, date: string | Date | null): string | null {
  if (!injured) return null;
  const label = injuryAvailabilityLabel(date);
  return [reason || "Listed as unavailable", label].filter(Boolean).join(" · ");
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
    injured: boolean;
    injury_reason: string | null;
    injury_date: string | Date | null;
  }>(
    `select r.rank, r.player_id, r.reason, p.name, p.short_name, p.club, p.position, p.age, p.current_price,
            p.injured, p.injury_reason, p.injury_date
     from recommendation_rows r
     join players p on p.id = r.player_id
     where r.section = $1
       and p.active = true
       and p.injured = false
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
    availability: availabilityFor(row.injured, row.injury_reason, row.injury_date),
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
      injured: boolean;
      injury_reason: string | null;
      injury_date: string | Date | null;
    }>(
      `select f.*, p.injured, p.injury_reason, p.injury_date
       from recommendation_fit_pool f
       join players p on p.id = f.player_id
       where p.active = true
         and p.injured = false
       order by f.rank_in_position asc, f.current_price desc`,
    ),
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
    cards.push({
      section: "fits_xi",
      rank: cards.length + 1,
      playerId: row.player_id,
      name: row.name,
      shortName: row.short_name,
      club: row.club,
      position: row.position_group,
      age: isValidPlayerAge(row.age) ? row.age : null,
      price: asNumber(row.current_price),
      reason: `Open ${slotLabel(row.position_group)} ${slot} · cash ${formatPlayMoney(cash)} · 20% cap room ${formatPlayMoney(maxCoins)}.`,
      availability: availabilityFor(row.injured, row.injury_reason, row.injury_date),
    });
    if (cards.length >= RECOMMENDATION_LIMIT) break;
  }
  return cards;
}

export async function readRecommendationBoard(userId?: number | null): Promise<RecommendationBoard> {
  const [inForm, risers, youngModel, meta, fitsXi] = await Promise.all([
    readSection("in_form").catch((error) => {
      logReadError("in_form read", error);
      return [];
    }),
    readSection("risers").catch((error) => {
      logReadError("risers read", error);
      return [];
    }),
    readSection("young_model").catch((error) => {
      logReadError("young_model read", error);
      return [];
    }),
    sql<{ value: string }>("select value from recommendation_meta where key = 'built_at'").catch((error) => {
      logReadError("meta read", error);
      return [];
    }),
    userId
      ? readFitsXi(userId).catch((error) => {
          logReadError("fits_xi read", error);
          return [];
        })
      : Promise.resolve([]),
  ]);
  const held = userId
    ? new Set(
        (
          await sql<{ player_id: string }>(
            "select player_id from holdings where user_id = $1",
            [userId],
          ).catch(() => [])
        ).map((row) => row.player_id),
      )
    : new Set<string>();
  const withoutHeld = (cards: RecommendationCard[]) =>
    cards.filter((card) => !held.has(card.playerId));

  return {
    basedOnData: true,
    computedAt: meta[0]?.value ?? null,
    inForm: withoutHeld(inForm),
    risers: withoutHeld(risers),
    youngModel: withoutHeld(youngModel),
    fitsXi: withoutHeld(fitsXi),
  };
}

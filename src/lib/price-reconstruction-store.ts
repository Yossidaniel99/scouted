import { asNumber, sql, withTransaction } from "./db";
import { extraLeaguesEnabled } from "./extra-leagues-flag";
import { visibleLeagues, type PositionGroup } from "./club-meta";
import { loadCalibratedLeagueStrengths } from "./league-calibration";
import {
  RECONSTRUCTION_METHOD,
  addUtcDays,
  reconstructDailySeries,
  reconstructionWindow,
} from "./price-reconstruction";
import {
  buildReconstructionDays,
  type ReconstructionFixtureRow,
  type ReconstructionMatchRow,
  type ReconstructionSeasonStatRow,
  type ReconstructionTransferRow,
} from "./reconstruction-inputs";
import { applyTransferOverrides } from "./transfer-guard";
import { mergeQuoteHistory, type QuoteHistoryPoint } from "./quote-change";
import { invalidateMarketCache } from "./market-cache";

export const RECONSTRUCTION_BREAK_NEUTRAL_VERSION = 1;

type PlayerRow = {
  id: string;
  api_player_id: number | null;
  name: string | null;
  birth_date: string | Date | null;
  age: number | null;
  position_group: PositionGroup;
  api_team_id: number | null;
  league_id: number | null;
  current_price: string | number;
  price_valued: boolean;
};

type MatchRow = ReconstructionMatchRow;
type TransferRow = ReconstructionTransferRow;
type SeasonStatRow = ReconstructionSeasonStatRow;
type FixtureRow = ReconstructionFixtureRow;

type LiveJoin = {
  date: string;
  price: number;
};

function dateOnly(value: string | Date | null | undefined): string | null {
  if (!value) return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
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
    `select id, api_player_id, name, birth_date, age, position_group, api_team_id, league_id,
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
      [player.api_player_id, addUtcDays(window.start, -400), end],
    ),
    sql<TransferRow>(
      `select transfer_date::text as transfer_date, from_team_id, to_team_id, from_team, to_team, fee_text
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
      [addUtcDays(window.start, -400), end, visibleLeagues(true).map((league) => league.id)],
    ),
  ]);

  const matchRows = matches.map((row) => ({
    ...row,
    match_date: dateOnly(row.match_date) ?? "",
    season: Number(row.season),
  }));
  const overrideRows = await sql<{
    stored_date: string;
    from_team: string | null;
    to_team: string | null;
    action: "suppress" | "redate";
    corrected_date: string | null;
  }>(
    `select stored_date::text as stored_date, from_team, to_team, action, corrected_date::text as corrected_date
     from transfer_row_overrides
     where api_player_id = $1`,
    [player.api_player_id],
  ).catch(() => []);
  const transferRows = applyTransferOverrides(
    transfers.map((row) => ({
      ...row,
      transfer_date: dateOnly(row.transfer_date) ?? "",
    })),
    overrideRows.map((row) => ({
      ...row,
      stored_date: dateOnly(row.stored_date) ?? "",
      corrected_date: row.corrected_date ? dateOnly(row.corrected_date) : null,
    })),
  );
  const fixtureRows = fixtures.map((row) => ({
    ...row,
    match_date: dateOnly(row.match_date) ?? "",
    season: Number(row.season),
  }));

  const firstDataDate = [
    matchRows.find((row) => row.match_date >= window.start)?.match_date,
    seasonStats.some((row) => row.minutes > 0) ? window.start : null,
  ].find((value): value is string => Boolean(value));
  const start = firstDataDate && firstDataDate > window.start ? firstDataDate : window.start;

  const curatedFees = await sql<{
    transfer_date: string;
    fee_millions: string | number;
    rights_pct: string | number | null;
  }>(
    `select transfer_date::text as transfer_date, fee_millions, rights_pct
     from curated_transfer_fees
     where api_player_id = $1
     order by transfer_date`,
    [player.api_player_id],
  ).catch(() => []);

  const days = buildReconstructionDays({
    start,
    end,
    player: {
      birthDate: dateOnly(player.birth_date),
      storedAge: player.age,
      positionGroup: player.position_group,
      teamId: player.api_team_id,
      leagueId: player.league_id,
      name: player.name,
    },
    matches: matchRows,
    transfers: transferRows,
    seasonStats,
    fixtures: fixtureRows,
  });

  const { resolveFeeRights } = await import("./fee-rights");
  const { FEE_MAX_WEIGHT, FEE_WINDOW_YEARS } = await import("./availability-value");
  const pricedDays = days.map((day) => {
    const latest = [...curatedFees]
      .filter((fee) => (dateOnly(fee.transfer_date) ?? "") <= day.date)
      .at(-1);
    if (!latest) return day;
    const feeDate = dateOnly(latest.transfer_date) ?? day.date;
    const years = Math.max(0, (Date.parse(`${day.date}T00:00:00Z`) - Date.parse(`${feeDate}T00:00:00Z`)) / (365.25 * 86_400_000));
    if (years > FEE_WINDOW_YEARS) return day;
    const rights = resolveFeeRights(Number(latest.fee_millions), latest.rights_pct);
    return {
      ...day,
      feeAnchorValue: rights.fee,
      feeAnchorWeight: FEE_MAX_WEIGHT * Math.max(0, 1 - years / FEE_WINDOW_YEARS),
    };
  });

  const result = reconstructDailySeries({
    days: pricedDays,
    joinPrice: join.price,
    joinDate: join.date,
  });
  const { slimReconstructionSeries } = await import("./reconstruction-slim");
  const storedPoints = slimReconstructionSeries(result.points);

  await withTransaction(async (tx) => {
    await tx.query("delete from price_reconstruction where player_id = $1", [playerId]);
    for (const point of storedPoints) {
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
      [playerId, join.date, join.price, result.anchored, storedPoints.length],
    );
  });

  await refreshDisplayedHistoryQuotes(playerId);
  return { points: storedPoints.length, skipped: false, anchored: result.anchored };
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

/** Update sparkline and 7-day % from merged history. Never changes current_price. */
export async function refreshDisplayedHistoryQuotes(playerId: string): Promise<void> {
  const { refreshDisplayedQuoteFields } = await import("./history-changes");
  await refreshDisplayedQuoteFields(playerId);
}

export async function reconstructPendingPlayers(limit = 80): Promise<number> {
  const { bulkWritesPaused } = await import("./storage-guard");
  if (await bulkWritesPaused()) return 0;
  await loadCalibratedLeagueStrengths().catch(() => undefined);
  const pending = await sql<{ player_id: string }>(
    `select s.player_id
     from price_reconstruction_state s
     join players p on p.id = s.player_id
     where s.status in ('pending', 'in_progress', 'error')
     order by s.updated_at asc, p.current_price desc, p.id asc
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
          and m.match_date > coalesce((s.updated_at at time zone 'UTC')::date, date '1970-01-01')
      )
  `).catch(() => undefined);
}

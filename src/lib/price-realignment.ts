import { asNumber, sql, withTransaction } from "./db";
import { dayKeyInZone } from "./day-key";
import { visibleLeagues } from "./club-meta";
import { extraLeaguesEnabled } from "./extra-leagues-flag";
import { MODEL_META } from "./valuation";

export const REALIGNMENT_KEY = "price_realign_far_gap_v1";

/** Gap above which the 30% daily step would hit the ±6% cap. */
export function realignmentGapThreshold(): number {
  return MODEL_META.dailyMoveCapPct / 100 / MODEL_META.dailyGapFraction;
}

export type RealignmentExample = {
  id: string;
  name: string;
  oldPrice: number;
  newPrice: number;
  target: number;
  changePct: number;
};

export type RealignmentReport = {
  key: string;
  status: "done" | "already-done" | "skipped-lock";
  date?: string;
  thresholdPct?: number;
  realigned?: number;
  up?: number;
  down?: number;
  skippedHumanHeld?: { id: string; name: string; price: number; target: number }[];
  largest?: RealignmentExample[];
  ranAt?: string;
};

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

type Candidate = {
  id: string;
  name: string;
  current_price: string | number;
  target_price: string | number;
  human_held: boolean;
};

/**
 * One-time realignment of active valued players whose price is more than 20%
 * from the model target. Prices move to the target; earlier stored history and
 * the pre-launch reconstruction are level-rescaled by new/old so charts stay
 * continuous. Guarded by a game_meta marker and per-player realignment marks.
 */
export async function runPriceRealignmentOnce(now = new Date()): Promise<RealignmentReport> {
  const { withBackgroundJob } = await import("./job-lock");
  const job = await withBackgroundJob("price-realignment", () => realignUnlocked(now));
  if (!job.ran) return { key: REALIGNMENT_KEY, status: "skipped-lock" };
  return job.value ?? { key: REALIGNMENT_KEY, status: "skipped-lock" };
}

async function realignUnlocked(now: Date): Promise<RealignmentReport> {
  const done = await sql<{ value: string }>("select value from game_meta where key = $1", [REALIGNMENT_KEY]);
  if (done.length > 0) {
    try {
      return { ...(JSON.parse(done[0]!.value) as RealignmentReport), status: "already-done" };
    } catch {
      return { key: REALIGNMENT_KEY, status: "already-done" };
    }
  }

  const date = dayKeyInZone(now);
  const threshold = realignmentGapThreshold();
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const examples: RealignmentExample[] = [];
  const skipped: RealignmentReport["skippedHumanHeld"] = [];
  let realigned = 0;
  let up = 0;
  let down = 0;
  let cursor = "";

  for (;;) {
    const rows = await sql<Candidate>(
      `select p.id, coalesce(p.short_name, p.name) as name, p.current_price, p.target_price,
              exists (
                select 1 from holdings h
                join users u on u.id = h.user_id
                where h.player_id = p.id and h.shares > 0
                  and coalesce(u.is_bot, false) = false
                  and coalesce(u.is_house, false) = false
              ) as human_held
       from players p
       where p.id > $1
         and p.active = true
         and p.merged_into is null
         and p.price_valued = true
         and p.current_price > 0
         and p.target_price is not null
         and p.league_id = any($2::int[])
         and abs(p.target_price / greatest(p.current_price, 0.5) - 1) > $3::numeric
         and not exists (
           select 1 from price_history r
           where r.player_id = p.id
             and jsonb_typeof(r.factors) = 'object'
             and r.factors ? 'realignment'
         )
       order by p.id
       limit 40`,
      [cursor, leagues, threshold],
    );
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1]!.id;

    const batch = rows.filter((row) => {
      if (!row.human_held) return true;
      skipped!.push({
        id: row.id,
        name: row.name,
        price: asNumber(row.current_price),
        target: asNumber(row.target_price),
      });
      return false;
    });
    if (batch.length === 0) {
      if (rows.length < 40) break;
      continue;
    }

    await withTransaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(7272745)");
      for (const row of batch) {
        const oldPrice = asNumber(row.current_price);
        const target = asNumber(row.target_price);
        const newPrice = round2(Math.max(0.5, target));
        if (!(oldPrice > 0) || !(newPrice > 0) || Math.abs(newPrice - oldPrice) < 0.005) continue;
        const factor = newPrice / oldPrice;
        const marker = {
          date,
          oldPrice: round2(oldPrice),
          newPrice,
          targetPrice: round2(target),
          factor: Math.round(factor * 1e8) / 1e8,
          key: REALIGNMENT_KEY,
        };

        await tx.query(
          `update price_reconstruction
           set price = round(price * $2::numeric, 4)
           where player_id = $1`,
          [row.id, factor],
        );
        await tx.query(
          `update price_history
           set price = round(price * $3::numeric, 4)
           where player_id = $1 and price_date < $2::date`,
          [row.id, date, factor],
        );

        const existing = await tx.query<{ factors: unknown; origin: string }>(
          "select factors, origin from price_history where player_id = $1 and price_date = $2::date",
          [row.id, date],
        );
        const priorFactors =
          existing.rows[0]?.factors && typeof existing.rows[0].factors === "object" && !Array.isArray(existing.rows[0].factors)
            ? (existing.rows[0].factors as Record<string, unknown>)
            : {};
        const factors = { ...priorFactors, realignment: marker, dailyGapFraction: MODEL_META.dailyGapFraction };
        if (existing.rows.length > 0) {
          await tx.query(
            `update price_history
             set price = $3, change_pct = 0, factors = $4::jsonb
             where player_id = $1 and price_date = $2::date`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        } else {
          await tx.query(
            `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
             values ($1, $2::date, $3, 0, $4::jsonb, 'daily')`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        }

        await tx.query(
          `update players
           set current_price = $2,
               prev_price = $2,
               change_pct = 0,
               price_updated_at = now()
           where id = $1`,
          [row.id, newPrice],
        );

        realigned += 1;
        if (newPrice > oldPrice) up += 1;
        else down += 1;
        examples.push({
          id: row.id,
          name: row.name,
          oldPrice: round2(oldPrice),
          newPrice,
          target: round2(target),
          changePct: Math.round((newPrice / oldPrice - 1) * 10000) / 100,
        });
      }
    });

    if (rows.length < 40) break;
  }

  examples.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const report: RealignmentReport = {
    key: REALIGNMENT_KEY,
    status: "done",
    date,
    thresholdPct: Math.round(threshold * 10000) / 100,
    realigned,
    up,
    down,
    skippedHumanHeld: skipped,
    largest: examples.slice(0, 8),
    ranAt: new Date().toISOString(),
  };

  await sql(
    `insert into game_meta (key, value) values ($1, $2)
     on conflict (key) do nothing`,
    [REALIGNMENT_KEY, JSON.stringify(report)],
  );

  const { invalidateMarketCache } = await import("./market-cache");
  invalidateMarketCache();
  try {
    const { refreshDisplayedQuoteFields } = await import("./history-changes");
    await refreshDisplayedQuoteFields();
  } catch (error) {
    console.warn("[realign] quote refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.warn("[realign] recommendations rebuild failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { refreshPortfolioValues } = await import("./portfolio");
    await refreshPortfolioValues();
    const { refreshStandingsNow } = await import("./standings-refresh");
    await refreshStandingsNow("realignment");
  } catch (error) {
    console.warn("[realign] standings refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildIndexHistory } = await import("./exchange-index");
    await rebuildIndexHistory();
  } catch (error) {
    console.warn("[realign] index rebuild failed:", error instanceof Error ? error.message : String(error));
  }

  console.log(
    "[realign] " + REALIGNMENT_KEY + " realigned=" + realigned + " up=" + up + " down=" + down +
      " skippedHumanHeld=" + skipped!.length,
  );
  return report;
}

export async function readRealignmentReport(): Promise<RealignmentReport | null> {
  const rows = await sql<{ value: string }>("select value from game_meta where key = $1", [REALIGNMENT_KEY]);
  if (rows.length === 0) return null;
  try {
    return JSON.parse(rows[0]!.value) as RealignmentReport;
  } catch {
    return { key: REALIGNMENT_KEY, status: "already-done" };
  }
}


export const CORRECTED_REALIGNMENT_KEY = "price_realign_corrected_targets_v1";

/**
 * Second one-time realignment, after club assignment and unused-season baseline fixes.
 * Separate game_meta marker from the first realignment. Players already marked by the
 * first realignment are eligible again. The per-player mark is stored under
 * factors.realignment so a same-day valuation rerun keeps the realigned price,
 * and under factors.realignmentCorrected so this pass stays idempotent.
 */
export async function runCorrectedTargetRealignmentOnce(now = new Date()): Promise<RealignmentReport> {
  const { withBackgroundJob } = await import("./job-lock");
  const job = await withBackgroundJob("price-realignment-corrected", () => realignCorrectedUnlocked(now));
  if (!job.ran) return { key: CORRECTED_REALIGNMENT_KEY, status: "skipped-lock" };
  return job.value ?? { key: CORRECTED_REALIGNMENT_KEY, status: "skipped-lock" };
}

async function realignCorrectedUnlocked(now: Date): Promise<RealignmentReport> {
  const done = await sql<{ value: string }>("select value from game_meta where key = $1", [CORRECTED_REALIGNMENT_KEY]);
  if (done.length > 0) {
    try {
      return { ...(JSON.parse(done[0]!.value) as RealignmentReport), status: "already-done" };
    } catch {
      return { key: CORRECTED_REALIGNMENT_KEY, status: "already-done" };
    }
  }

  const date = dayKeyInZone(now);
  const threshold = realignmentGapThreshold();
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const examples: RealignmentExample[] = [];
  const skipped: RealignmentReport["skippedHumanHeld"] = [];
  let realigned = 0;
  let up = 0;
  let down = 0;
  let cursor = "";

  for (;;) {
    const rows = await sql<Candidate>(
      `select p.id, coalesce(p.short_name, p.name) as name, p.current_price, p.target_price,
              exists (
                select 1 from holdings h
                join users u on u.id = h.user_id
                where h.player_id = p.id and h.shares > 0
                  and coalesce(u.is_bot, false) = false
                  and coalesce(u.is_house, false) = false
              ) as human_held
       from players p
       where p.id > $1
         and p.active = true
         and p.merged_into is null
         and p.price_valued = true
         and p.current_price > 0
         and p.target_price is not null
         and p.league_id = any($2::int[])
         and abs(p.target_price / greatest(p.current_price, 0.5) - 1) > $3::numeric
         and not exists (
           select 1 from price_history r
           where r.player_id = p.id
             and jsonb_typeof(r.factors) = 'object'
             and r.factors ? 'realignmentCorrected'
         )
       order by p.id
       limit 40`,
      [cursor, leagues, threshold],
    );
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1]!.id;

    const batch = rows.filter((row) => {
      if (!row.human_held) return true;
      skipped!.push({
        id: row.id,
        name: row.name,
        price: asNumber(row.current_price),
        target: asNumber(row.target_price),
      });
      return false;
    });
    if (batch.length === 0) {
      if (rows.length < 40) break;
      continue;
    }

    await withTransaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(7272746)");
      for (const row of batch) {
        const oldPrice = asNumber(row.current_price);
        const target = asNumber(row.target_price);
        const newPrice = round2(Math.max(0.5, target));
        if (!(oldPrice > 0) || !(newPrice > 0) || Math.abs(newPrice - oldPrice) < 0.005) continue;
        const factor = newPrice / oldPrice;
        const marker = {
          date,
          oldPrice: round2(oldPrice),
          newPrice,
          targetPrice: round2(target),
          factor: Math.round(factor * 1e8) / 1e8,
          key: CORRECTED_REALIGNMENT_KEY,
        };

        await tx.query(
          `update price_reconstruction
           set price = round(price * $2::numeric, 4)
           where player_id = $1`,
          [row.id, factor],
        );
        await tx.query(
          `update price_history
           set price = round(price * $3::numeric, 4)
           where player_id = $1 and price_date < $2::date`,
          [row.id, date, factor],
        );

        const existing = await tx.query<{ factors: unknown; origin: string }>(
          "select factors, origin from price_history where player_id = $1 and price_date = $2::date",
          [row.id, date],
        );
        const priorFactors =
          existing.rows[0]?.factors && typeof existing.rows[0].factors === "object" && !Array.isArray(existing.rows[0].factors)
            ? (existing.rows[0].factors as Record<string, unknown>)
            : {};
        const factors = {
          ...priorFactors,
          realignment: marker,
          realignmentCorrected: marker,
          dailyGapFraction: MODEL_META.dailyGapFraction,
        };
        if (existing.rows.length > 0) {
          await tx.query(
            `update price_history
             set price = $3, change_pct = 0, factors = $4::jsonb
             where player_id = $1 and price_date = $2::date`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        } else {
          await tx.query(
            `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
             values ($1, $2::date, $3, 0, $4::jsonb, 'daily')`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        }

        await tx.query(
          `update players
           set current_price = $2,
               prev_price = $2,
               change_pct = 0,
               price_updated_at = now()
           where id = $1`,
          [row.id, newPrice],
        );

        realigned += 1;
        if (newPrice > oldPrice) up += 1;
        else down += 1;
        examples.push({
          id: row.id,
          name: row.name,
          oldPrice: round2(oldPrice),
          newPrice,
          target: round2(target),
          changePct: Math.round((newPrice / oldPrice - 1) * 10000) / 100,
        });
      }
    });

    if (rows.length < 40) break;
  }

  examples.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const report: RealignmentReport = {
    key: CORRECTED_REALIGNMENT_KEY,
    status: "done",
    date,
    thresholdPct: Math.round(threshold * 10000) / 100,
    realigned,
    up,
    down,
    skippedHumanHeld: skipped,
    largest: examples.slice(0, 12),
    ranAt: new Date().toISOString(),
  };

  await sql(
    `insert into game_meta (key, value) values ($1, $2)
     on conflict (key) do nothing`,
    [CORRECTED_REALIGNMENT_KEY, JSON.stringify(report)],
  );

  const { invalidateMarketCache } = await import("./market-cache");
  invalidateMarketCache();
  try {
    const { refreshDisplayedQuoteFields } = await import("./history-changes");
    await refreshDisplayedQuoteFields();
  } catch (error) {
    console.warn("[realign] quote refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.warn("[realign] recommendations rebuild failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { refreshPortfolioValues } = await import("./portfolio");
    await refreshPortfolioValues();
    const { refreshStandingsNow } = await import("./standings-refresh");
    await refreshStandingsNow("realignment-corrected");
  } catch (error) {
    console.warn("[realign] standings refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildIndexHistory } = await import("./exchange-index");
    await rebuildIndexHistory();
  } catch (error) {
    console.warn("[realign] index rebuild failed:", error instanceof Error ? error.message : String(error));
  }

  console.log(
    "[realign] " + CORRECTED_REALIGNMENT_KEY + " realigned=" + realigned + " up=" + up + " down=" + down +
      " skippedHumanHeld=" + skipped!.length,
  );
  return report;
}

export const DAMPED_REALIGNMENT_KEY = "price_realign_damped_targets_v1";

/**
 * Third one-time realignment, after unused-season damping with the injury exemption.
 * Separate marker; players realigned by either earlier pass remain eligible.
 * Same threshold, history rescaling, human-holder exclusion and derived-data refresh.
 */
export async function runDampedTargetRealignmentOnce(now = new Date()): Promise<RealignmentReport> {
  const { withBackgroundJob } = await import("./job-lock");
  const job = await withBackgroundJob("price-realignment-damped", () => realignDampedUnlocked(now));
  if (!job.ran) return { key: DAMPED_REALIGNMENT_KEY, status: "skipped-lock" };
  return job.value ?? { key: DAMPED_REALIGNMENT_KEY, status: "skipped-lock" };
}

async function realignDampedUnlocked(now: Date): Promise<RealignmentReport> {
  const done = await sql<{ value: string }>("select value from game_meta where key = $1", [DAMPED_REALIGNMENT_KEY]);
  if (done.length > 0) {
    try {
      return { ...(JSON.parse(done[0]!.value) as RealignmentReport), status: "already-done" };
    } catch {
      return { key: DAMPED_REALIGNMENT_KEY, status: "already-done" };
    }
  }

  const date = dayKeyInZone(now);
  // Never consume this one-time pass against targets published without damping.
  const damped = await sql(
    "select 1 from price_history where price_date = $1::date and jsonb_typeof(factors) = 'object' and factors ? 'unusedSeason' limit 1",
    [date],
  );
  if (damped.length === 0) {
    console.warn("[realign] damped-targets deferred: current valuations have no unused-season damping data");
    return { key: DAMPED_REALIGNMENT_KEY, status: "skipped-lock" };
  }
  const threshold = realignmentGapThreshold();
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const examples: RealignmentExample[] = [];
  const skipped: RealignmentReport["skippedHumanHeld"] = [];
  let realigned = 0;
  let up = 0;
  let down = 0;
  let cursor = "";

  for (;;) {
    const rows = await sql<Candidate>(
      `select p.id, coalesce(p.short_name, p.name) as name, p.current_price, p.target_price,
              exists (
                select 1 from holdings h
                join users u on u.id = h.user_id
                where h.player_id = p.id and h.shares > 0
                  and coalesce(u.is_bot, false) = false
                  and coalesce(u.is_house, false) = false
              ) as human_held
       from players p
       where p.id > $1
         and p.active = true
         and p.merged_into is null
         and p.price_valued = true
         and p.current_price > 0
         and p.target_price is not null
         and p.league_id = any($2::int[])
         and abs(p.target_price / greatest(p.current_price, 0.5) - 1) > $3::numeric
         and not exists (
           select 1 from price_history r
           where r.player_id = p.id
             and jsonb_typeof(r.factors) = 'object'
             and r.factors ? 'realignmentDamped'
         )
       order by p.id
       limit 40`,
      [cursor, leagues, threshold],
    );
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1]!.id;

    const batch = rows.filter((row) => {
      if (!row.human_held) return true;
      skipped!.push({
        id: row.id,
        name: row.name,
        price: asNumber(row.current_price),
        target: asNumber(row.target_price),
      });
      return false;
    });
    if (batch.length === 0) {
      if (rows.length < 40) break;
      continue;
    }

    await withTransaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(7272745)");
      for (const row of batch) {
        const oldPrice = asNumber(row.current_price);
        const target = asNumber(row.target_price);
        const newPrice = round2(Math.max(0.5, target));
        if (!(oldPrice > 0) || !(newPrice > 0) || Math.abs(newPrice - oldPrice) < 0.005) continue;
        const factor = newPrice / oldPrice;
        const marker = {
          date,
          oldPrice: round2(oldPrice),
          newPrice,
          targetPrice: round2(target),
          factor: Math.round(factor * 1e8) / 1e8,
          key: DAMPED_REALIGNMENT_KEY,
        };

        await tx.query(
          `update price_reconstruction
           set price = round(price * $2::numeric, 4)
           where player_id = $1`,
          [row.id, factor],
        );
        await tx.query(
          `update price_history
           set price = round(price * $3::numeric, 4)
           where player_id = $1 and price_date < $2::date`,
          [row.id, date, factor],
        );

        const existing = await tx.query<{ factors: unknown; origin: string }>(
          "select factors, origin from price_history where player_id = $1 and price_date = $2::date",
          [row.id, date],
        );
        const priorFactors =
          existing.rows[0]?.factors && typeof existing.rows[0].factors === "object" && !Array.isArray(existing.rows[0].factors)
            ? (existing.rows[0].factors as Record<string, unknown>)
            : {};
        const factors = {
          ...priorFactors,
          realignment: marker,
          realignmentDamped: marker,
          dailyGapFraction: MODEL_META.dailyGapFraction,
        };
        if (existing.rows.length > 0) {
          await tx.query(
            `update price_history
             set price = $3, change_pct = 0, factors = $4::jsonb
             where player_id = $1 and price_date = $2::date`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        } else {
          await tx.query(
            `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
             values ($1, $2::date, $3, 0, $4::jsonb, 'daily')`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        }

        await tx.query(
          `update players
           set current_price = $2,
               prev_price = $2,
               change_pct = 0,
               price_updated_at = now()
           where id = $1`,
          [row.id, newPrice],
        );

        realigned += 1;
        if (newPrice > oldPrice) up += 1;
        else down += 1;
        examples.push({
          id: row.id,
          name: row.name,
          oldPrice: round2(oldPrice),
          newPrice,
          target: round2(target),
          changePct: Math.round((newPrice / oldPrice - 1) * 10000) / 100,
        });
      }
    });

    if (rows.length < 40) break;
  }

  examples.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const report: RealignmentReport = {
    key: DAMPED_REALIGNMENT_KEY,
    status: "done",
    date,
    thresholdPct: Math.round(threshold * 10000) / 100,
    realigned,
    up,
    down,
    skippedHumanHeld: skipped,
    largest: examples.slice(0, 12),
    ranAt: new Date().toISOString(),
  };

  await sql(
    `insert into game_meta (key, value) values ($1, $2)
     on conflict (key) do nothing`,
    [DAMPED_REALIGNMENT_KEY, JSON.stringify(report)],
  );

  const { invalidateMarketCache } = await import("./market-cache");
  invalidateMarketCache();
  try {
    const { refreshDisplayedQuoteFields } = await import("./history-changes");
    await refreshDisplayedQuoteFields();
  } catch (error) {
    console.warn("[realign] quote refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.warn("[realign] recommendations rebuild failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { refreshPortfolioValues } = await import("./portfolio");
    await refreshPortfolioValues();
    const { refreshStandingsNow } = await import("./standings-refresh");
    await refreshStandingsNow("realignment-damped");
  } catch (error) {
    console.warn("[realign] standings refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildIndexHistory } = await import("./exchange-index");
    await rebuildIndexHistory();
  } catch (error) {
    console.warn("[realign] index rebuild failed:", error instanceof Error ? error.message : String(error));
  }

  console.log(
    "[realign] " + DAMPED_REALIGNMENT_KEY + " realigned=" + realigned + " up=" + up + " down=" + down +
      " skippedHumanHeld=" + skipped!.length,
  );
  return report;
}

export const CORRECTED_DATA_REALIGNMENT_KEY = "price_realign_corrected_data_v1";

/**
 * Fourth one-time realignment, after the substantial-season damping floor and the
 * transfer and match-log repairs. Separate marker; earlier realignments stay eligible.
 * Same threshold, single-factor history rescale, human-holder exclusion and derived-data refresh.
 */
export async function runCorrectedDataRealignmentOnce(now = new Date()): Promise<RealignmentReport> {
  const { withBackgroundJob } = await import("./job-lock");
  const job = await withBackgroundJob("price-realignment-corrected-data", () => realignCorrectedDataUnlocked(now));
  if (!job.ran) return { key: CORRECTED_DATA_REALIGNMENT_KEY, status: "skipped-lock" };
  return job.value ?? { key: CORRECTED_DATA_REALIGNMENT_KEY, status: "skipped-lock" };
}

async function realignCorrectedDataUnlocked(now: Date): Promise<RealignmentReport> {
  const done = await sql<{ value: string }>("select value from game_meta where key = $1", [CORRECTED_DATA_REALIGNMENT_KEY]);
  if (done.length > 0) {
    try {
      return { ...(JSON.parse(done[0]!.value) as RealignmentReport), status: "already-done" };
    } catch {
      return { key: CORRECTED_DATA_REALIGNMENT_KEY, status: "already-done" };
    }
  }

  const date = dayKeyInZone(now);
  // Never consume this one-time pass against targets published without damping.
  const damped = await sql(
    "select 1 from price_history where price_date = $1::date and jsonb_typeof(factors) = 'object' and factors ? 'unusedSeason' limit 1",
    [date],
  );
  if (damped.length === 0) {
    console.warn("[realign] corrected-data deferred: current valuations have no unused-season damping data");
    return { key: CORRECTED_DATA_REALIGNMENT_KEY, status: "skipped-lock" };
  }
  const threshold = realignmentGapThreshold();
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const examples: RealignmentExample[] = [];
  const skipped: RealignmentReport["skippedHumanHeld"] = [];
  let realigned = 0;
  let up = 0;
  let down = 0;
  let cursor = "";

  for (;;) {
    const rows = await sql<Candidate>(
      `select p.id, coalesce(p.short_name, p.name) as name, p.current_price, p.target_price,
              exists (
                select 1 from holdings h
                join users u on u.id = h.user_id
                where h.player_id = p.id and h.shares > 0
                  and coalesce(u.is_bot, false) = false
                  and coalesce(u.is_house, false) = false
              ) as human_held
       from players p
       where p.id > $1
         and p.active = true
         and p.merged_into is null
         and p.price_valued = true
         and p.current_price > 0
         and p.target_price is not null
         and p.league_id = any($2::int[])
         and abs(p.target_price / greatest(p.current_price, 0.5) - 1) > $3::numeric
         and not exists (
           select 1 from price_history r
           where r.player_id = p.id
             and jsonb_typeof(r.factors) = 'object'
             and r.factors ? 'realignmentCorrectedData'
         )
       order by p.id
       limit 40`,
      [cursor, leagues, threshold],
    );
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1]!.id;

    const batch = rows.filter((row) => {
      if (!row.human_held) return true;
      skipped!.push({
        id: row.id,
        name: row.name,
        price: asNumber(row.current_price),
        target: asNumber(row.target_price),
      });
      return false;
    });
    if (batch.length === 0) {
      if (rows.length < 40) break;
      continue;
    }

    await withTransaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(7272745)");
      for (const row of batch) {
        const oldPrice = asNumber(row.current_price);
        const target = asNumber(row.target_price);
        const newPrice = round2(Math.max(0.5, target));
        if (!(oldPrice > 0) || !(newPrice > 0) || Math.abs(newPrice - oldPrice) < 0.005) continue;
        const factor = newPrice / oldPrice;
        const marker = {
          date,
          oldPrice: round2(oldPrice),
          newPrice,
          targetPrice: round2(target),
          factor: Math.round(factor * 1e8) / 1e8,
          key: CORRECTED_DATA_REALIGNMENT_KEY,
        };

        await tx.query(
          `update price_reconstruction
           set price = round(price * $2::numeric, 4)
           where player_id = $1`,
          [row.id, factor],
        );
        await tx.query(
          `update price_history
           set price = round(price * $3::numeric, 4)
           where player_id = $1 and price_date < $2::date`,
          [row.id, date, factor],
        );

        const existing = await tx.query<{ factors: unknown; origin: string }>(
          "select factors, origin from price_history where player_id = $1 and price_date = $2::date",
          [row.id, date],
        );
        const priorFactors =
          existing.rows[0]?.factors && typeof existing.rows[0].factors === "object" && !Array.isArray(existing.rows[0].factors)
            ? (existing.rows[0].factors as Record<string, unknown>)
            : {};
        const factors = {
          ...priorFactors,
          realignment: marker,
          realignmentCorrectedData: marker,
          dailyGapFraction: MODEL_META.dailyGapFraction,
        };
        if (existing.rows.length > 0) {
          await tx.query(
            `update price_history
             set price = $3, change_pct = 0, factors = $4::jsonb
             where player_id = $1 and price_date = $2::date`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        } else {
          await tx.query(
            `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
             values ($1, $2::date, $3, 0, $4::jsonb, 'daily')`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        }

        await tx.query(
          `update players
           set current_price = $2,
               prev_price = $2,
               change_pct = 0,
               price_updated_at = now()
           where id = $1`,
          [row.id, newPrice],
        );

        realigned += 1;
        if (newPrice > oldPrice) up += 1;
        else down += 1;
        examples.push({
          id: row.id,
          name: row.name,
          oldPrice: round2(oldPrice),
          newPrice,
          target: round2(target),
          changePct: Math.round((newPrice / oldPrice - 1) * 10000) / 100,
        });
      }
    });

    if (rows.length < 40) break;
  }

  examples.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const report: RealignmentReport = {
    key: CORRECTED_DATA_REALIGNMENT_KEY,
    status: "done",
    date,
    thresholdPct: Math.round(threshold * 10000) / 100,
    realigned,
    up,
    down,
    skippedHumanHeld: skipped,
    largest: examples.slice(0, 12),
    ranAt: new Date().toISOString(),
  };

  await sql(
    `insert into game_meta (key, value) values ($1, $2)
     on conflict (key) do nothing`,
    [CORRECTED_DATA_REALIGNMENT_KEY, JSON.stringify(report)],
  );

  const { invalidateMarketCache } = await import("./market-cache");
  invalidateMarketCache();
  try {
    const { refreshDisplayedQuoteFields } = await import("./history-changes");
    await refreshDisplayedQuoteFields();
  } catch (error) {
    console.warn("[realign] quote refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.warn("[realign] recommendations rebuild failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { refreshPortfolioValues } = await import("./portfolio");
    await refreshPortfolioValues();
    const { refreshStandingsNow } = await import("./standings-refresh");
    await refreshStandingsNow("realignment-corrected-data");
  } catch (error) {
    console.warn("[realign] standings refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildIndexHistory } = await import("./exchange-index");
    await rebuildIndexHistory();
  } catch (error) {
    console.warn("[realign] index rebuild failed:", error instanceof Error ? error.message : String(error));
  }

  console.log(
    "[realign] " + CORRECTED_DATA_REALIGNMENT_KEY + " realigned=" + realigned + " up=" + up + " down=" + down +
      " skippedHumanHeld=" + skipped!.length,
  );
  return report;
}

export const INJURY_FEE_REALIGNMENT_KEY = "price_realign_injury_fee_v1";

/**
 * Fifth one-time realignment, after the injury-aware valuation and transfer-fee anchor. Separate marker; earlier realignments stay eligible.
 * Same threshold, single-factor history rescale, human-holder exclusion and derived-data refresh.
 */
export async function runInjuryFeeRealignmentOnce(now = new Date()): Promise<RealignmentReport> {
  const { withBackgroundJob } = await import("./job-lock");
  const job = await withBackgroundJob("price-realignment-injury-fee", () => realignInjuryFeeUnlocked(now));
  if (!job.ran) return { key: INJURY_FEE_REALIGNMENT_KEY, status: "skipped-lock" };
  return job.value ?? { key: INJURY_FEE_REALIGNMENT_KEY, status: "skipped-lock" };
}

async function realignInjuryFeeUnlocked(now: Date): Promise<RealignmentReport> {
  const done = await sql<{ value: string }>("select value from game_meta where key = $1", [INJURY_FEE_REALIGNMENT_KEY]);
  if (done.length > 0) {
    try {
      return { ...(JSON.parse(done[0]!.value) as RealignmentReport), status: "already-done" };
    } catch {
      return { key: INJURY_FEE_REALIGNMENT_KEY, status: "already-done" };
    }
  }

  const date = dayKeyInZone(now);
  // Never consume this one-time pass against targets published without damping.
  const damped = await sql(
    "select 1 from price_history where price_date = $1::date and jsonb_typeof(factors) = 'object' and factors ? 'availabilityModel' limit 1",
    [date],
  );
  if (damped.length === 0) {
    console.warn("[realign] injury-fee deferred: current valuations have no injury-aware availability data");
    return { key: INJURY_FEE_REALIGNMENT_KEY, status: "skipped-lock" };
  }
  const threshold = realignmentGapThreshold();
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const examples: RealignmentExample[] = [];
  const skipped: RealignmentReport["skippedHumanHeld"] = [];
  let realigned = 0;
  let up = 0;
  let down = 0;
  let cursor = "";

  for (;;) {
    const rows = await sql<Candidate>(
      `select p.id, coalesce(p.short_name, p.name) as name, p.current_price, p.target_price,
              exists (
                select 1 from holdings h
                join users u on u.id = h.user_id
                where h.player_id = p.id and h.shares > 0
                  and coalesce(u.is_bot, false) = false
                  and coalesce(u.is_house, false) = false
              ) as human_held
       from players p
       where p.id > $1
         and p.active = true
         and p.merged_into is null
         and p.price_valued = true
         and p.current_price > 0
         and p.target_price is not null
         and p.league_id = any($2::int[])
         and abs(p.target_price / greatest(p.current_price, 0.5) - 1) > $3::numeric
         and not exists (
           select 1 from price_history r
           where r.player_id = p.id
             and jsonb_typeof(r.factors) = 'object'
             and r.factors ? 'realignmentInjuryFee'
         )
       order by p.id
       limit 40`,
      [cursor, leagues, threshold],
    );
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1]!.id;

    const batch = rows.filter((row) => {
      if (!row.human_held) return true;
      skipped!.push({
        id: row.id,
        name: row.name,
        price: asNumber(row.current_price),
        target: asNumber(row.target_price),
      });
      return false;
    });
    if (batch.length === 0) {
      if (rows.length < 40) break;
      continue;
    }

    await withTransaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(7272745)");
      for (const row of batch) {
        const oldPrice = asNumber(row.current_price);
        const target = asNumber(row.target_price);
        const newPrice = round2(Math.max(0.5, target));
        if (!(oldPrice > 0) || !(newPrice > 0) || Math.abs(newPrice - oldPrice) < 0.005) continue;
        const factor = newPrice / oldPrice;
        const marker = {
          date,
          oldPrice: round2(oldPrice),
          newPrice,
          targetPrice: round2(target),
          factor: Math.round(factor * 1e8) / 1e8,
          key: INJURY_FEE_REALIGNMENT_KEY,
        };

        await tx.query(
          `update price_reconstruction
           set price = round(price * $2::numeric, 4)
           where player_id = $1`,
          [row.id, factor],
        );
        await tx.query(
          `update price_history
           set price = round(price * $3::numeric, 4)
           where player_id = $1 and price_date < $2::date`,
          [row.id, date, factor],
        );

        const existing = await tx.query<{ factors: unknown; origin: string }>(
          "select factors, origin from price_history where player_id = $1 and price_date = $2::date",
          [row.id, date],
        );
        const priorFactors =
          existing.rows[0]?.factors && typeof existing.rows[0].factors === "object" && !Array.isArray(existing.rows[0].factors)
            ? (existing.rows[0].factors as Record<string, unknown>)
            : {};
        const factors = {
          ...priorFactors,
          realignment: marker,
          realignmentInjuryFee: marker,
          dailyGapFraction: MODEL_META.dailyGapFraction,
        };
        if (existing.rows.length > 0) {
          await tx.query(
            `update price_history
             set price = $3, change_pct = 0, factors = $4::jsonb
             where player_id = $1 and price_date = $2::date`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        } else {
          await tx.query(
            `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
             values ($1, $2::date, $3, 0, $4::jsonb, 'daily')`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        }

        await tx.query(
          `update players
           set current_price = $2,
               prev_price = $2,
               change_pct = 0,
               price_updated_at = now()
           where id = $1`,
          [row.id, newPrice],
        );

        realigned += 1;
        if (newPrice > oldPrice) up += 1;
        else down += 1;
        examples.push({
          id: row.id,
          name: row.name,
          oldPrice: round2(oldPrice),
          newPrice,
          target: round2(target),
          changePct: Math.round((newPrice / oldPrice - 1) * 10000) / 100,
        });
      }
    });

    if (rows.length < 40) break;
  }

  examples.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const report: RealignmentReport = {
    key: INJURY_FEE_REALIGNMENT_KEY,
    status: "done",
    date,
    thresholdPct: Math.round(threshold * 10000) / 100,
    realigned,
    up,
    down,
    skippedHumanHeld: skipped,
    largest: examples.slice(0, 12),
    ranAt: new Date().toISOString(),
  };

  await sql(
    `insert into game_meta (key, value) values ($1, $2)
     on conflict (key) do nothing`,
    [INJURY_FEE_REALIGNMENT_KEY, JSON.stringify(report)],
  );

  const { invalidateMarketCache } = await import("./market-cache");
  invalidateMarketCache();
  try {
    const { refreshDisplayedQuoteFields } = await import("./history-changes");
    await refreshDisplayedQuoteFields();
  } catch (error) {
    console.warn("[realign] quote refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.warn("[realign] recommendations rebuild failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { refreshPortfolioValues } = await import("./portfolio");
    await refreshPortfolioValues();
    const { refreshStandingsNow } = await import("./standings-refresh");
    await refreshStandingsNow("realignment-injury-fee");
  } catch (error) {
    console.warn("[realign] standings refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildIndexHistory } = await import("./exchange-index");
    await rebuildIndexHistory();
  } catch (error) {
    console.warn("[realign] index rebuild failed:", error instanceof Error ? error.message : String(error));
  }

  console.log(
    "[realign] " + INJURY_FEE_REALIGNMENT_KEY + " realigned=" + realigned + " up=" + up + " down=" + down +
      " skippedHumanHeld=" + skipped!.length,
  );
  return report;
}

export const TIGHTENED_INJURY_REALIGNMENT_KEY = "price_realign_injury_tightened_v1";

/**
 * Sixth one-time realignment, after squad absence stopped counting as unavailable and the unused-player fee cap. Separate marker; earlier realignments stay eligible.
 * Same threshold, single-factor history rescale, human-holder exclusion and derived-data refresh.
 */
export async function runTightenedInjuryRealignmentOnce(now = new Date()): Promise<RealignmentReport> {
  const { withBackgroundJob } = await import("./job-lock");
  const job = await withBackgroundJob("price-realignment-injury-tightened", () => realignTightenedInjuryUnlocked(now));
  if (!job.ran) return { key: TIGHTENED_INJURY_REALIGNMENT_KEY, status: "skipped-lock" };
  return job.value ?? { key: TIGHTENED_INJURY_REALIGNMENT_KEY, status: "skipped-lock" };
}

async function realignTightenedInjuryUnlocked(now: Date): Promise<RealignmentReport> {
  const done = await sql<{ value: string }>("select value from game_meta where key = $1", [TIGHTENED_INJURY_REALIGNMENT_KEY]);
  if (done.length > 0) {
    try {
      return { ...(JSON.parse(done[0]!.value) as RealignmentReport), status: "already-done" };
    } catch {
      return { key: TIGHTENED_INJURY_REALIGNMENT_KEY, status: "already-done" };
    }
  }

  const date = dayKeyInZone(now);
  // Never consume this one-time pass against targets published without damping.
  const damped = await sql(
    "select 1 from price_history where price_date = $1::date and jsonb_typeof(factors) = 'object' and factors ? 'availabilityModel' and (factors->'availabilityModel') ? 'feeCapApplied' limit 1",
    [date],
  );
  if (damped.length === 0) {
    console.warn("[realign] injury-tightened deferred: current valuations have no injury-aware availability data");
    return { key: TIGHTENED_INJURY_REALIGNMENT_KEY, status: "skipped-lock" };
  }
  const threshold = realignmentGapThreshold();
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const examples: RealignmentExample[] = [];
  const skipped: RealignmentReport["skippedHumanHeld"] = [];
  let realigned = 0;
  let up = 0;
  let down = 0;
  let cursor = "";

  for (;;) {
    const rows = await sql<Candidate>(
      `select p.id, coalesce(p.short_name, p.name) as name, p.current_price, p.target_price,
              exists (
                select 1 from holdings h
                join users u on u.id = h.user_id
                where h.player_id = p.id and h.shares > 0
                  and coalesce(u.is_bot, false) = false
                  and coalesce(u.is_house, false) = false
              ) as human_held
       from players p
       where p.id > $1
         and p.active = true
         and p.merged_into is null
         and p.price_valued = true
         and p.current_price > 0
         and p.target_price is not null
         and p.league_id = any($2::int[])
         and abs(p.target_price / greatest(p.current_price, 0.5) - 1) > $3::numeric
         and not exists (
           select 1 from price_history r
           where r.player_id = p.id
             and jsonb_typeof(r.factors) = 'object'
             and r.factors ? 'realignmentInjuryTightened'
         )
       order by p.id
       limit 40`,
      [cursor, leagues, threshold],
    );
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1]!.id;

    const batch = rows.filter((row) => {
      if (!row.human_held) return true;
      skipped!.push({
        id: row.id,
        name: row.name,
        price: asNumber(row.current_price),
        target: asNumber(row.target_price),
      });
      return false;
    });
    if (batch.length === 0) {
      if (rows.length < 40) break;
      continue;
    }

    await withTransaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(7272745)");
      for (const row of batch) {
        const oldPrice = asNumber(row.current_price);
        const target = asNumber(row.target_price);
        const newPrice = round2(Math.max(0.5, target));
        if (!(oldPrice > 0) || !(newPrice > 0) || Math.abs(newPrice - oldPrice) < 0.005) continue;
        const factor = newPrice / oldPrice;
        const marker = {
          date,
          oldPrice: round2(oldPrice),
          newPrice,
          targetPrice: round2(target),
          factor: Math.round(factor * 1e8) / 1e8,
          key: TIGHTENED_INJURY_REALIGNMENT_KEY,
        };

        await tx.query(
          `update price_reconstruction
           set price = round(price * $2::numeric, 4)
           where player_id = $1`,
          [row.id, factor],
        );
        await tx.query(
          `update price_history
           set price = round(price * $3::numeric, 4)
           where player_id = $1 and price_date < $2::date`,
          [row.id, date, factor],
        );

        const existing = await tx.query<{ factors: unknown; origin: string }>(
          "select factors, origin from price_history where player_id = $1 and price_date = $2::date",
          [row.id, date],
        );
        const priorFactors =
          existing.rows[0]?.factors && typeof existing.rows[0].factors === "object" && !Array.isArray(existing.rows[0].factors)
            ? (existing.rows[0].factors as Record<string, unknown>)
            : {};
        const factors = {
          ...priorFactors,
          realignment: marker,
          realignmentInjuryTightened: marker,
          dailyGapFraction: MODEL_META.dailyGapFraction,
        };
        if (existing.rows.length > 0) {
          await tx.query(
            `update price_history
             set price = $3, change_pct = 0, factors = $4::jsonb
             where player_id = $1 and price_date = $2::date`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        } else {
          await tx.query(
            `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
             values ($1, $2::date, $3, 0, $4::jsonb, 'daily')`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        }

        await tx.query(
          `update players
           set current_price = $2,
               prev_price = $2,
               change_pct = 0,
               price_updated_at = now()
           where id = $1`,
          [row.id, newPrice],
        );

        realigned += 1;
        if (newPrice > oldPrice) up += 1;
        else down += 1;
        examples.push({
          id: row.id,
          name: row.name,
          oldPrice: round2(oldPrice),
          newPrice,
          target: round2(target),
          changePct: Math.round((newPrice / oldPrice - 1) * 10000) / 100,
        });
      }
    });

    if (rows.length < 40) break;
  }

  examples.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const report: RealignmentReport = {
    key: TIGHTENED_INJURY_REALIGNMENT_KEY,
    status: "done",
    date,
    thresholdPct: Math.round(threshold * 10000) / 100,
    realigned,
    up,
    down,
    skippedHumanHeld: skipped,
    largest: examples.slice(0, 12),
    ranAt: new Date().toISOString(),
  };

  await sql(
    `insert into game_meta (key, value) values ($1, $2)
     on conflict (key) do nothing`,
    [TIGHTENED_INJURY_REALIGNMENT_KEY, JSON.stringify(report)],
  );

  const { invalidateMarketCache } = await import("./market-cache");
  invalidateMarketCache();
  try {
    const { refreshDisplayedQuoteFields } = await import("./history-changes");
    await refreshDisplayedQuoteFields();
  } catch (error) {
    console.warn("[realign] quote refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.warn("[realign] recommendations rebuild failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { refreshPortfolioValues } = await import("./portfolio");
    await refreshPortfolioValues();
    const { refreshStandingsNow } = await import("./standings-refresh");
    await refreshStandingsNow("realignment-injury-tightened");
  } catch (error) {
    console.warn("[realign] standings refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildIndexHistory } = await import("./exchange-index");
    await rebuildIndexHistory();
  } catch (error) {
    console.warn("[realign] index rebuild failed:", error instanceof Error ? error.message : String(error));
  }

  console.log(
    "[realign] " + TIGHTENED_INJURY_REALIGNMENT_KEY + " realigned=" + realigned + " up=" + up + " down=" + down +
      " skippedHumanHeld=" + skipped!.length,
  );
  return report;
}

export const FEE_WEIGHT_REALIGNMENT_KEY = "price_realign_fee_weight_v1";

/**
 * Sixth one-time realignment, after squad absence stopped counting as unavailable and the unused-player fee cap. Separate marker; earlier realignments stay eligible.
 * Same threshold, single-factor history rescale, human-holder exclusion and derived-data refresh.
 */
export async function runFeeWeightRealignmentOnce(now = new Date()): Promise<RealignmentReport> {
  const { withBackgroundJob } = await import("./job-lock");
  const job = await withBackgroundJob("price-realignment-fee-weight", () => realignFeeWeightUnlocked(now));
  if (!job.ran) return { key: FEE_WEIGHT_REALIGNMENT_KEY, status: "skipped-lock" };
  return job.value ?? { key: FEE_WEIGHT_REALIGNMENT_KEY, status: "skipped-lock" };
}

async function realignFeeWeightUnlocked(now: Date): Promise<RealignmentReport> {
  const done = await sql<{ value: string }>("select value from game_meta where key = $1", [FEE_WEIGHT_REALIGNMENT_KEY]);
  if (done.length > 0) {
    try {
      return { ...(JSON.parse(done[0]!.value) as RealignmentReport), status: "already-done" };
    } catch {
      return { key: FEE_WEIGHT_REALIGNMENT_KEY, status: "already-done" };
    }
  }

  const date = dayKeyInZone(now);
  // Never consume this one-time pass against targets published without damping.
  const damped = await sql(
    "select 1 from price_history where price_date = $1::date and jsonb_typeof(factors) = 'object' and factors ? 'availabilityModel' and (factors->'availabilityModel') ? 'feeCapApplied' limit 1",
    [date],
  );
  if (damped.length === 0) {
    console.warn("[realign] fee-weight deferred: current valuations have no injury-aware availability data");
    return { key: FEE_WEIGHT_REALIGNMENT_KEY, status: "skipped-lock" };
  }
  const threshold = realignmentGapThreshold();
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const examples: RealignmentExample[] = [];
  const skipped: RealignmentReport["skippedHumanHeld"] = [];
  let realigned = 0;
  let up = 0;
  let down = 0;
  let cursor = "";

  for (;;) {
    const rows = await sql<Candidate>(
      `select p.id, coalesce(p.short_name, p.name) as name, p.current_price, p.target_price,
              exists (
                select 1 from holdings h
                join users u on u.id = h.user_id
                where h.player_id = p.id and h.shares > 0
                  and coalesce(u.is_bot, false) = false
                  and coalesce(u.is_house, false) = false
              ) as human_held
       from players p
       where p.id > $1
         and p.active = true
         and p.merged_into is null
         and p.price_valued = true
         and p.current_price > 0
         and p.target_price is not null
         and p.league_id = any($2::int[])
         and abs(p.target_price / greatest(p.current_price, 0.5) - 1) > $3::numeric
         and not exists (
           select 1 from price_history r
           where r.player_id = p.id
             and jsonb_typeof(r.factors) = 'object'
             and r.factors ? 'realignmentFeeWeight'
         )
       order by p.id
       limit 40`,
      [cursor, leagues, threshold],
    );
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1]!.id;

    const batch = rows.filter((row) => {
      if (!row.human_held) return true;
      skipped!.push({
        id: row.id,
        name: row.name,
        price: asNumber(row.current_price),
        target: asNumber(row.target_price),
      });
      return false;
    });
    if (batch.length === 0) {
      if (rows.length < 40) break;
      continue;
    }

    await withTransaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(7272745)");
      for (const row of batch) {
        const oldPrice = asNumber(row.current_price);
        const target = asNumber(row.target_price);
        const newPrice = round2(Math.max(0.5, target));
        if (!(oldPrice > 0) || !(newPrice > 0) || Math.abs(newPrice - oldPrice) < 0.005) continue;
        const factor = newPrice / oldPrice;
        const marker = {
          date,
          oldPrice: round2(oldPrice),
          newPrice,
          targetPrice: round2(target),
          factor: Math.round(factor * 1e8) / 1e8,
          key: FEE_WEIGHT_REALIGNMENT_KEY,
        };

        await tx.query(
          `update price_reconstruction
           set price = round(price * $2::numeric, 4)
           where player_id = $1`,
          [row.id, factor],
        );
        await tx.query(
          `update price_history
           set price = round(price * $3::numeric, 4)
           where player_id = $1 and price_date < $2::date`,
          [row.id, date, factor],
        );

        const existing = await tx.query<{ factors: unknown; origin: string }>(
          "select factors, origin from price_history where player_id = $1 and price_date = $2::date",
          [row.id, date],
        );
        const priorFactors =
          existing.rows[0]?.factors && typeof existing.rows[0].factors === "object" && !Array.isArray(existing.rows[0].factors)
            ? (existing.rows[0].factors as Record<string, unknown>)
            : {};
        const factors = {
          ...priorFactors,
          realignment: marker,
          realignmentFeeWeight: marker,
          dailyGapFraction: MODEL_META.dailyGapFraction,
        };
        if (existing.rows.length > 0) {
          await tx.query(
            `update price_history
             set price = $3, change_pct = 0, factors = $4::jsonb
             where player_id = $1 and price_date = $2::date`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        } else {
          await tx.query(
            `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
             values ($1, $2::date, $3, 0, $4::jsonb, 'daily')`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        }

        await tx.query(
          `update players
           set current_price = $2,
               prev_price = $2,
               change_pct = 0,
               price_updated_at = now()
           where id = $1`,
          [row.id, newPrice],
        );

        realigned += 1;
        if (newPrice > oldPrice) up += 1;
        else down += 1;
        examples.push({
          id: row.id,
          name: row.name,
          oldPrice: round2(oldPrice),
          newPrice,
          target: round2(target),
          changePct: Math.round((newPrice / oldPrice - 1) * 10000) / 100,
        });
      }
    });

    if (rows.length < 40) break;
  }

  examples.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const report: RealignmentReport = {
    key: FEE_WEIGHT_REALIGNMENT_KEY,
    status: "done",
    date,
    thresholdPct: Math.round(threshold * 10000) / 100,
    realigned,
    up,
    down,
    skippedHumanHeld: skipped,
    largest: examples.slice(0, 12),
    ranAt: new Date().toISOString(),
  };

  await sql(
    `insert into game_meta (key, value) values ($1, $2)
     on conflict (key) do nothing`,
    [FEE_WEIGHT_REALIGNMENT_KEY, JSON.stringify(report)],
  );

  const { invalidateMarketCache } = await import("./market-cache");
  invalidateMarketCache();
  try {
    const { refreshDisplayedQuoteFields } = await import("./history-changes");
    await refreshDisplayedQuoteFields();
  } catch (error) {
    console.warn("[realign] quote refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.warn("[realign] recommendations rebuild failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { refreshPortfolioValues } = await import("./portfolio");
    await refreshPortfolioValues();
    const { refreshStandingsNow } = await import("./standings-refresh");
    await refreshStandingsNow("realignment-fee-weight");
  } catch (error) {
    console.warn("[realign] standings refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildIndexHistory } = await import("./exchange-index");
    await rebuildIndexHistory();
  } catch (error) {
    console.warn("[realign] index rebuild failed:", error instanceof Error ? error.message : String(error));
  }

  console.log(
    "[realign] " + FEE_WEIGHT_REALIGNMENT_KEY + " realigned=" + realigned + " up=" + up + " down=" + down +
      " skippedHumanHeld=" + skipped!.length,
  );
  return report;
}

export const CURATED_FEES_REALIGNMENT_KEY = "price_realign_curated_fees_v1";

/**
 * Sixth one-time realignment, after squad absence stopped counting as unavailable and the unused-player fee cap. Separate marker; earlier realignments stay eligible.
 * Same threshold, single-factor history rescale, human-holder exclusion and derived-data refresh.
 */
export async function runCuratedFeesRealignmentOnce(now = new Date()): Promise<RealignmentReport> {
  const { withBackgroundJob } = await import("./job-lock");
  const job = await withBackgroundJob("price-realignment-curated-fees", () => realignCuratedFeesUnlocked(now));
  if (!job.ran) return { key: CURATED_FEES_REALIGNMENT_KEY, status: "skipped-lock" };
  return job.value ?? { key: CURATED_FEES_REALIGNMENT_KEY, status: "skipped-lock" };
}

async function realignCuratedFeesUnlocked(now: Date): Promise<RealignmentReport> {
  const done = await sql<{ value: string }>("select value from game_meta where key = $1", [CURATED_FEES_REALIGNMENT_KEY]);
  if (done.length > 0) {
    try {
      return { ...(JSON.parse(done[0]!.value) as RealignmentReport), status: "already-done" };
    } catch {
      return { key: CURATED_FEES_REALIGNMENT_KEY, status: "already-done" };
    }
  }

  const date = dayKeyInZone(now);
  // Never consume this one-time pass against targets published without damping.
  const damped = await sql(
    "select 1 from price_history where price_date = $1::date and jsonb_typeof(factors) = 'object' and factors ? 'availabilityModel' and (factors->'availabilityModel') ? 'feeCapApplied' limit 1",
    [date],
  );
  if (damped.length === 0) {
    console.warn("[realign] curated-fees deferred: current valuations have no injury-aware availability data");
    return { key: CURATED_FEES_REALIGNMENT_KEY, status: "skipped-lock" };
  }
  const threshold = realignmentGapThreshold();
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const examples: RealignmentExample[] = [];
  const skipped: RealignmentReport["skippedHumanHeld"] = [];
  let realigned = 0;
  let up = 0;
  let down = 0;
  let cursor = "";

  for (;;) {
    const rows = await sql<Candidate>(
      `select p.id, coalesce(p.short_name, p.name) as name, p.current_price, p.target_price,
              exists (
                select 1 from holdings h
                join users u on u.id = h.user_id
                where h.player_id = p.id and h.shares > 0
                  and coalesce(u.is_bot, false) = false
                  and coalesce(u.is_house, false) = false
              ) as human_held
       from players p
       where p.id > $1
         and p.active = true
         and p.merged_into is null
         and p.price_valued = true
         and p.current_price > 0
         and p.target_price is not null
         and p.league_id = any($2::int[])
         and abs(p.target_price / greatest(p.current_price, 0.5) - 1) > $3::numeric
         and not exists (
           select 1 from price_history r
           where r.player_id = p.id
             and jsonb_typeof(r.factors) = 'object'
             and r.factors ? 'realignmentCuratedFees'
         )
       order by p.id
       limit 40`,
      [cursor, leagues, threshold],
    );
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1]!.id;

    const batch = rows.filter((row) => {
      if (!row.human_held) return true;
      skipped!.push({
        id: row.id,
        name: row.name,
        price: asNumber(row.current_price),
        target: asNumber(row.target_price),
      });
      return false;
    });
    if (batch.length === 0) {
      if (rows.length < 40) break;
      continue;
    }

    await withTransaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(7272745)");
      for (const row of batch) {
        const oldPrice = asNumber(row.current_price);
        const target = asNumber(row.target_price);
        const newPrice = round2(Math.max(0.5, target));
        if (!(oldPrice > 0) || !(newPrice > 0) || Math.abs(newPrice - oldPrice) < 0.005) continue;
        const factor = newPrice / oldPrice;
        const marker = {
          date,
          oldPrice: round2(oldPrice),
          newPrice,
          targetPrice: round2(target),
          factor: Math.round(factor * 1e8) / 1e8,
          key: CURATED_FEES_REALIGNMENT_KEY,
        };

        await tx.query(
          `update price_reconstruction
           set price = round(price * $2::numeric, 4)
           where player_id = $1`,
          [row.id, factor],
        );
        await tx.query(
          `update price_history
           set price = round(price * $3::numeric, 4)
           where player_id = $1 and price_date < $2::date`,
          [row.id, date, factor],
        );

        const existing = await tx.query<{ factors: unknown; origin: string }>(
          "select factors, origin from price_history where player_id = $1 and price_date = $2::date",
          [row.id, date],
        );
        const priorFactors =
          existing.rows[0]?.factors && typeof existing.rows[0].factors === "object" && !Array.isArray(existing.rows[0].factors)
            ? (existing.rows[0].factors as Record<string, unknown>)
            : {};
        const factors = {
          ...priorFactors,
          realignment: marker,
          realignmentCuratedFees: marker,
          dailyGapFraction: MODEL_META.dailyGapFraction,
        };
        if (existing.rows.length > 0) {
          await tx.query(
            `update price_history
             set price = $3, change_pct = 0, factors = $4::jsonb
             where player_id = $1 and price_date = $2::date`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        } else {
          await tx.query(
            `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
             values ($1, $2::date, $3, 0, $4::jsonb, 'daily')`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        }

        await tx.query(
          `update players
           set current_price = $2,
               prev_price = $2,
               change_pct = 0,
               price_updated_at = now()
           where id = $1`,
          [row.id, newPrice],
        );

        realigned += 1;
        if (newPrice > oldPrice) up += 1;
        else down += 1;
        examples.push({
          id: row.id,
          name: row.name,
          oldPrice: round2(oldPrice),
          newPrice,
          target: round2(target),
          changePct: Math.round((newPrice / oldPrice - 1) * 10000) / 100,
        });
      }
    });

    if (rows.length < 40) break;
  }

  examples.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const report: RealignmentReport = {
    key: CURATED_FEES_REALIGNMENT_KEY,
    status: "done",
    date,
    thresholdPct: Math.round(threshold * 10000) / 100,
    realigned,
    up,
    down,
    skippedHumanHeld: skipped,
    largest: examples.slice(0, 12),
    ranAt: new Date().toISOString(),
  };

  await sql(
    `insert into game_meta (key, value) values ($1, $2)
     on conflict (key) do nothing`,
    [CURATED_FEES_REALIGNMENT_KEY, JSON.stringify(report)],
  );

  const { invalidateMarketCache } = await import("./market-cache");
  invalidateMarketCache();
  try {
    const { refreshDisplayedQuoteFields } = await import("./history-changes");
    await refreshDisplayedQuoteFields();
  } catch (error) {
    console.warn("[realign] quote refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.warn("[realign] recommendations rebuild failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { refreshPortfolioValues } = await import("./portfolio");
    await refreshPortfolioValues();
    const { refreshStandingsNow } = await import("./standings-refresh");
    await refreshStandingsNow("realignment-curated-fees");
  } catch (error) {
    console.warn("[realign] standings refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildIndexHistory } = await import("./exchange-index");
    await rebuildIndexHistory();
  } catch (error) {
    console.warn("[realign] index rebuild failed:", error instanceof Error ? error.message : String(error));
  }

  console.log(
    "[realign] " + CURATED_FEES_REALIGNMENT_KEY + " realigned=" + realigned + " up=" + up + " down=" + down +
      " skippedHumanHeld=" + skipped!.length,
  );
  return report;
}

export const CURATED_FEES_2_REALIGNMENT_KEY = "price_realign_curated_fees_v2";

/**
 * Sixth one-time realignment, after squad absence stopped counting as unavailable and the unused-player fee cap. Separate marker; earlier realignments stay eligible.
 * Same threshold, single-factor history rescale, human-holder exclusion and derived-data refresh.
 */
export async function runCuratedFeesSecondRealignmentOnce(now = new Date()): Promise<RealignmentReport> {
  const { withBackgroundJob } = await import("./job-lock");
  const job = await withBackgroundJob("price-realignment-curated-fees-2", () => realignCuratedFeesSecondUnlocked(now));
  if (!job.ran) return { key: CURATED_FEES_2_REALIGNMENT_KEY, status: "skipped-lock" };
  return job.value ?? { key: CURATED_FEES_2_REALIGNMENT_KEY, status: "skipped-lock" };
}

async function realignCuratedFeesSecondUnlocked(now: Date): Promise<RealignmentReport> {
  const done = await sql<{ value: string }>("select value from game_meta where key = $1", [CURATED_FEES_2_REALIGNMENT_KEY]);
  if (done.length > 0) {
    try {
      return { ...(JSON.parse(done[0]!.value) as RealignmentReport), status: "already-done" };
    } catch {
      return { key: CURATED_FEES_2_REALIGNMENT_KEY, status: "already-done" };
    }
  }

  const date = dayKeyInZone(now);
  // Never consume this one-time pass against targets published without damping.
  const damped = await sql(
    "select 1 from price_history where price_date = $1::date and jsonb_typeof(factors) = 'object' and factors ? 'availabilityModel' and (factors->'availabilityModel') ? 'feeCapApplied' limit 1",
    [date],
  );
  if (damped.length === 0) {
    console.warn("[realign] curated-fees-2 deferred: current valuations have no injury-aware availability data");
    return { key: CURATED_FEES_2_REALIGNMENT_KEY, status: "skipped-lock" };
  }
  const threshold = realignmentGapThreshold();
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const examples: RealignmentExample[] = [];
  const skipped: RealignmentReport["skippedHumanHeld"] = [];
  let realigned = 0;
  let up = 0;
  let down = 0;
  let cursor = "";

  for (;;) {
    const rows = await sql<Candidate>(
      `select p.id, coalesce(p.short_name, p.name) as name, p.current_price, p.target_price,
              exists (
                select 1 from holdings h
                join users u on u.id = h.user_id
                where h.player_id = p.id and h.shares > 0
                  and coalesce(u.is_bot, false) = false
                  and coalesce(u.is_house, false) = false
              ) as human_held
       from players p
       where p.id > $1
         and p.active = true
         and p.merged_into is null
         and p.price_valued = true
         and p.current_price > 0
         and p.target_price is not null
         and p.league_id = any($2::int[])
         and abs(p.target_price / greatest(p.current_price, 0.5) - 1) > $3::numeric
         and not exists (
           select 1 from price_history r
           where r.player_id = p.id
             and jsonb_typeof(r.factors) = 'object'
             and r.factors ? 'realignmentCuratedFees2'
         )
       order by p.id
       limit 40`,
      [cursor, leagues, threshold],
    );
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1]!.id;

    const batch = rows.filter((row) => {
      if (!row.human_held) return true;
      skipped!.push({
        id: row.id,
        name: row.name,
        price: asNumber(row.current_price),
        target: asNumber(row.target_price),
      });
      return false;
    });
    if (batch.length === 0) {
      if (rows.length < 40) break;
      continue;
    }

    await withTransaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(7272745)");
      for (const row of batch) {
        const oldPrice = asNumber(row.current_price);
        const target = asNumber(row.target_price);
        const newPrice = round2(Math.max(0.5, target));
        if (!(oldPrice > 0) || !(newPrice > 0) || Math.abs(newPrice - oldPrice) < 0.005) continue;
        const factor = newPrice / oldPrice;
        const marker = {
          date,
          oldPrice: round2(oldPrice),
          newPrice,
          targetPrice: round2(target),
          factor: Math.round(factor * 1e8) / 1e8,
          key: CURATED_FEES_2_REALIGNMENT_KEY,
        };

        await tx.query(
          `update price_reconstruction
           set price = round(price * $2::numeric, 4)
           where player_id = $1`,
          [row.id, factor],
        );
        await tx.query(
          `update price_history
           set price = round(price * $3::numeric, 4)
           where player_id = $1 and price_date < $2::date`,
          [row.id, date, factor],
        );

        const existing = await tx.query<{ factors: unknown; origin: string }>(
          "select factors, origin from price_history where player_id = $1 and price_date = $2::date",
          [row.id, date],
        );
        const priorFactors =
          existing.rows[0]?.factors && typeof existing.rows[0].factors === "object" && !Array.isArray(existing.rows[0].factors)
            ? (existing.rows[0].factors as Record<string, unknown>)
            : {};
        const factors = {
          ...priorFactors,
          realignment: marker,
          realignmentCuratedFees2: marker,
          dailyGapFraction: MODEL_META.dailyGapFraction,
        };
        if (existing.rows.length > 0) {
          await tx.query(
            `update price_history
             set price = $3, change_pct = 0, factors = $4::jsonb
             where player_id = $1 and price_date = $2::date`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        } else {
          await tx.query(
            `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
             values ($1, $2::date, $3, 0, $4::jsonb, 'daily')`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        }

        await tx.query(
          `update players
           set current_price = $2,
               prev_price = $2,
               change_pct = 0,
               price_updated_at = now()
           where id = $1`,
          [row.id, newPrice],
        );

        realigned += 1;
        if (newPrice > oldPrice) up += 1;
        else down += 1;
        examples.push({
          id: row.id,
          name: row.name,
          oldPrice: round2(oldPrice),
          newPrice,
          target: round2(target),
          changePct: Math.round((newPrice / oldPrice - 1) * 10000) / 100,
        });
      }
    });

    if (rows.length < 40) break;
  }

  examples.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const report: RealignmentReport = {
    key: CURATED_FEES_2_REALIGNMENT_KEY,
    status: "done",
    date,
    thresholdPct: Math.round(threshold * 10000) / 100,
    realigned,
    up,
    down,
    skippedHumanHeld: skipped,
    largest: examples.slice(0, 12),
    ranAt: new Date().toISOString(),
  };

  await sql(
    `insert into game_meta (key, value) values ($1, $2)
     on conflict (key) do nothing`,
    [CURATED_FEES_2_REALIGNMENT_KEY, JSON.stringify(report)],
  );

  const { invalidateMarketCache } = await import("./market-cache");
  invalidateMarketCache();
  try {
    const { refreshDisplayedQuoteFields } = await import("./history-changes");
    await refreshDisplayedQuoteFields();
  } catch (error) {
    console.warn("[realign] quote refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.warn("[realign] recommendations rebuild failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { refreshPortfolioValues } = await import("./portfolio");
    await refreshPortfolioValues();
    const { refreshStandingsNow } = await import("./standings-refresh");
    await refreshStandingsNow("realignment-curated-fees-2");
  } catch (error) {
    console.warn("[realign] standings refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildIndexHistory } = await import("./exchange-index");
    await rebuildIndexHistory();
  } catch (error) {
    console.warn("[realign] index rebuild failed:", error instanceof Error ? error.message : String(error));
  }

  console.log(
    "[realign] " + CURATED_FEES_2_REALIGNMENT_KEY + " realigned=" + realigned + " up=" + up + " down=" + down +
      " skippedHumanHeld=" + skipped!.length,
  );
  return report;
}

export const CURATED_FEES_3_REALIGNMENT_KEY = "price_realign_curated_fees_v3";

/**
 * Sixth one-time realignment, after squad absence stopped counting as unavailable and the unused-player fee cap. Separate marker; earlier realignments stay eligible.
 * Same threshold, single-factor history rescale, human-holder exclusion and derived-data refresh.
 */
export async function runCuratedFeesThirdRealignmentOnce(now = new Date()): Promise<RealignmentReport> {
  const { withBackgroundJob } = await import("./job-lock");
  const job = await withBackgroundJob("price-realignment-curated-fees-3", () => realignCuratedFeesThirdUnlocked(now));
  if (!job.ran) return { key: CURATED_FEES_3_REALIGNMENT_KEY, status: "skipped-lock" };
  return job.value ?? { key: CURATED_FEES_3_REALIGNMENT_KEY, status: "skipped-lock" };
}

async function realignCuratedFeesThirdUnlocked(now: Date): Promise<RealignmentReport> {
  const done = await sql<{ value: string }>("select value from game_meta where key = $1", [CURATED_FEES_3_REALIGNMENT_KEY]);
  if (done.length > 0) {
    try {
      return { ...(JSON.parse(done[0]!.value) as RealignmentReport), status: "already-done" };
    } catch {
      return { key: CURATED_FEES_3_REALIGNMENT_KEY, status: "already-done" };
    }
  }

  const date = dayKeyInZone(now);
  // Never consume this one-time pass against targets published without damping.
  const damped = await sql(
    "select 1 from price_history where price_date = $1::date and jsonb_typeof(factors) = 'object' and factors ? 'availabilityModel' and (factors->'availabilityModel') ? 'feeCapApplied' limit 1",
    [date],
  );
  if (damped.length === 0) {
    console.warn("[realign] curated-fees-3 deferred: current valuations have no injury-aware availability data");
    return { key: CURATED_FEES_3_REALIGNMENT_KEY, status: "skipped-lock" };
  }
  const threshold = realignmentGapThreshold();
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const examples: RealignmentExample[] = [];
  const skipped: RealignmentReport["skippedHumanHeld"] = [];
  let realigned = 0;
  let up = 0;
  let down = 0;
  let cursor = "";

  for (;;) {
    const rows = await sql<Candidate>(
      `select p.id, coalesce(p.short_name, p.name) as name, p.current_price, p.target_price,
              exists (
                select 1 from holdings h
                join users u on u.id = h.user_id
                where h.player_id = p.id and h.shares > 0
                  and coalesce(u.is_bot, false) = false
                  and coalesce(u.is_house, false) = false
              ) as human_held
       from players p
       where p.id > $1
         and p.active = true
         and p.merged_into is null
         and p.price_valued = true
         and p.current_price > 0
         and p.target_price is not null
         and p.league_id = any($2::int[])
         and abs(p.target_price / greatest(p.current_price, 0.5) - 1) > $3::numeric
         and not exists (
           select 1 from price_history r
           where r.player_id = p.id
             and jsonb_typeof(r.factors) = 'object'
             and r.factors ? 'realignmentCuratedFees3'
         )
       order by p.id
       limit 40`,
      [cursor, leagues, threshold],
    );
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1]!.id;

    const batch = rows.filter((row) => {
      if (!row.human_held) return true;
      skipped!.push({
        id: row.id,
        name: row.name,
        price: asNumber(row.current_price),
        target: asNumber(row.target_price),
      });
      return false;
    });
    if (batch.length === 0) {
      if (rows.length < 40) break;
      continue;
    }

    await withTransaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(7272745)");
      for (const row of batch) {
        const oldPrice = asNumber(row.current_price);
        const target = asNumber(row.target_price);
        const newPrice = round2(Math.max(0.5, target));
        if (!(oldPrice > 0) || !(newPrice > 0) || Math.abs(newPrice - oldPrice) < 0.005) continue;
        const factor = newPrice / oldPrice;
        const marker = {
          date,
          oldPrice: round2(oldPrice),
          newPrice,
          targetPrice: round2(target),
          factor: Math.round(factor * 1e8) / 1e8,
          key: CURATED_FEES_3_REALIGNMENT_KEY,
        };

        await tx.query(
          `update price_reconstruction
           set price = round(price * $2::numeric, 4)
           where player_id = $1`,
          [row.id, factor],
        );
        await tx.query(
          `update price_history
           set price = round(price * $3::numeric, 4)
           where player_id = $1 and price_date < $2::date`,
          [row.id, date, factor],
        );

        const existing = await tx.query<{ factors: unknown; origin: string }>(
          "select factors, origin from price_history where player_id = $1 and price_date = $2::date",
          [row.id, date],
        );
        const priorFactors =
          existing.rows[0]?.factors && typeof existing.rows[0].factors === "object" && !Array.isArray(existing.rows[0].factors)
            ? (existing.rows[0].factors as Record<string, unknown>)
            : {};
        const factors = {
          ...priorFactors,
          realignment: marker,
          realignmentCuratedFees3: marker,
          dailyGapFraction: MODEL_META.dailyGapFraction,
        };
        if (existing.rows.length > 0) {
          await tx.query(
            `update price_history
             set price = $3, change_pct = 0, factors = $4::jsonb
             where player_id = $1 and price_date = $2::date`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        } else {
          await tx.query(
            `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
             values ($1, $2::date, $3, 0, $4::jsonb, 'daily')`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        }

        await tx.query(
          `update players
           set current_price = $2,
               prev_price = $2,
               change_pct = 0,
               price_updated_at = now()
           where id = $1`,
          [row.id, newPrice],
        );

        realigned += 1;
        if (newPrice > oldPrice) up += 1;
        else down += 1;
        examples.push({
          id: row.id,
          name: row.name,
          oldPrice: round2(oldPrice),
          newPrice,
          target: round2(target),
          changePct: Math.round((newPrice / oldPrice - 1) * 10000) / 100,
        });
      }
    });

    if (rows.length < 40) break;
  }

  examples.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const report: RealignmentReport = {
    key: CURATED_FEES_3_REALIGNMENT_KEY,
    status: "done",
    date,
    thresholdPct: Math.round(threshold * 10000) / 100,
    realigned,
    up,
    down,
    skippedHumanHeld: skipped,
    largest: examples.slice(0, 12),
    ranAt: new Date().toISOString(),
  };

  await sql(
    `insert into game_meta (key, value) values ($1, $2)
     on conflict (key) do nothing`,
    [CURATED_FEES_3_REALIGNMENT_KEY, JSON.stringify(report)],
  );

  const { invalidateMarketCache } = await import("./market-cache");
  invalidateMarketCache();
  try {
    const { refreshDisplayedQuoteFields } = await import("./history-changes");
    await refreshDisplayedQuoteFields();
  } catch (error) {
    console.warn("[realign] quote refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.warn("[realign] recommendations rebuild failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { refreshPortfolioValues } = await import("./portfolio");
    await refreshPortfolioValues();
    const { refreshStandingsNow } = await import("./standings-refresh");
    await refreshStandingsNow("realignment-curated-fees-3");
  } catch (error) {
    console.warn("[realign] standings refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildIndexHistory } = await import("./exchange-index");
    await rebuildIndexHistory();
  } catch (error) {
    console.warn("[realign] index rebuild failed:", error instanceof Error ? error.message : String(error));
  }

  console.log(
    "[realign] " + CURATED_FEES_3_REALIGNMENT_KEY + " realigned=" + realigned + " up=" + up + " down=" + down +
      " skippedHumanHeld=" + skipped!.length,
  );
  return report;
}

export const PARTIAL_RIGHTS_REALIGNMENT_KEY = "price_realign_partial_rights_v1";

/**
 * One-time realignment for players whose curated fee was corrected for partial economic rights.
 * Same threshold, single-factor history rescale, human-holder exclusion and derived-data refresh.
 */
export async function runPartialRightsRealignmentOnce(now = new Date()): Promise<RealignmentReport> {
  const { withBackgroundJob } = await import("./job-lock");
  const job = await withBackgroundJob("price-realignment-partial-rights", () => realignPartialRightsUnlocked(now));
  if (!job.ran) return { key: PARTIAL_RIGHTS_REALIGNMENT_KEY, status: "skipped-lock" };
  return job.value ?? { key: PARTIAL_RIGHTS_REALIGNMENT_KEY, status: "skipped-lock" };
}

async function realignPartialRightsUnlocked(now: Date): Promise<RealignmentReport> {
  const done = await sql<{ value: string }>("select value from game_meta where key = $1", [PARTIAL_RIGHTS_REALIGNMENT_KEY]);
  if (done.length > 0) {
    try {
      return { ...(JSON.parse(done[0]!.value) as RealignmentReport), status: "already-done" };
    } catch {
      return { key: PARTIAL_RIGHTS_REALIGNMENT_KEY, status: "already-done" };
    }
  }

  const date = dayKeyInZone(now);
  // Never consume this one-time pass against targets published without damping.
  const damped = await sql(
    "select 1 from price_history where price_date = $1::date and jsonb_typeof(factors) = 'object' and factors ? 'availabilityModel' and (factors->'availabilityModel') ? 'feeCapApplied' limit 1",
    [date],
  );
  const corrected = await sql(
    "select 1 from price_history where price_date = $1::date and jsonb_typeof(factors) = 'object' and jsonb_typeof(factors->'availabilityModel'->'fee') = 'object' and (factors->'availabilityModel'->'fee') ? 'rightsPct' limit 1",
    [date],
  );
  if (damped.length === 0 || corrected.length === 0) {
    console.warn("[realign] partial-rights deferred: corrected partial-rights valuations are not published");
    return { key: PARTIAL_RIGHTS_REALIGNMENT_KEY, status: "skipped-lock" };
  }
  const threshold = realignmentGapThreshold();
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const examples: RealignmentExample[] = [];
  const skipped: RealignmentReport["skippedHumanHeld"] = [];
  let realigned = 0;
  let up = 0;
  let down = 0;
  let cursor = "";

  for (;;) {
    const rows = await sql<Candidate>(
      `select p.id, coalesce(p.short_name, p.name) as name, p.current_price, p.target_price,
              exists (
                select 1 from holdings h
                join users u on u.id = h.user_id
                where h.player_id = p.id and h.shares > 0
                  and coalesce(u.is_bot, false) = false
                  and coalesce(u.is_house, false) = false
              ) as human_held
       from players p
       where p.id > $1
         and p.active = true
         and p.merged_into is null
         and p.price_valued = true
         and p.current_price > 0
         and p.target_price is not null
         and p.league_id = any($2::int[])
         and exists (
           select 1 from curated_transfer_fees c
           where c.rights_pct < 100
             and c.api_player_id = p.api_player_id
         )
         and abs(p.target_price / greatest(p.current_price, 0.5) - 1) > $3::numeric
         and not exists (
           select 1 from price_history r
           where r.player_id = p.id
             and jsonb_typeof(r.factors) = 'object'
             and r.factors ? 'realignmentPartialRights'
         )
       order by p.id
       limit 40`,
      [cursor, leagues, threshold],
    );
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1]!.id;

    const batch = rows.filter((row) => {
      if (!row.human_held) return true;
      skipped!.push({
        id: row.id,
        name: row.name,
        price: asNumber(row.current_price),
        target: asNumber(row.target_price),
      });
      return false;
    });
    if (batch.length === 0) {
      if (rows.length < 40) break;
      continue;
    }

    await withTransaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(7272745)");
      for (const row of batch) {
        const oldPrice = asNumber(row.current_price);
        const target = asNumber(row.target_price);
        const newPrice = round2(Math.max(0.5, target));
        if (!(oldPrice > 0) || !(newPrice > 0) || Math.abs(newPrice - oldPrice) < 0.005) continue;
        const factor = newPrice / oldPrice;
        const marker = {
          date,
          oldPrice: round2(oldPrice),
          newPrice,
          targetPrice: round2(target),
          factor: Math.round(factor * 1e8) / 1e8,
          key: PARTIAL_RIGHTS_REALIGNMENT_KEY,
        };

        await tx.query(
          `update price_reconstruction
           set price = round(price * $2::numeric, 4)
           where player_id = $1`,
          [row.id, factor],
        );
        await tx.query(
          `update price_history
           set price = round(price * $3::numeric, 4)
           where player_id = $1 and price_date < $2::date`,
          [row.id, date, factor],
        );

        const existing = await tx.query<{ factors: unknown; origin: string }>(
          "select factors, origin from price_history where player_id = $1 and price_date = $2::date",
          [row.id, date],
        );
        const priorFactors =
          existing.rows[0]?.factors && typeof existing.rows[0].factors === "object" && !Array.isArray(existing.rows[0].factors)
            ? (existing.rows[0].factors as Record<string, unknown>)
            : {};
        const factors = {
          ...priorFactors,
          realignment: marker,
          realignmentPartialRights: marker,
          dailyGapFraction: MODEL_META.dailyGapFraction,
        };
        if (existing.rows.length > 0) {
          await tx.query(
            `update price_history
             set price = $3, change_pct = 0, factors = $4::jsonb
             where player_id = $1 and price_date = $2::date`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        } else {
          await tx.query(
            `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
             values ($1, $2::date, $3, 0, $4::jsonb, 'daily')`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        }

        await tx.query(
          `update players
           set current_price = $2,
               prev_price = $2,
               change_pct = 0,
               price_updated_at = now()
           where id = $1`,
          [row.id, newPrice],
        );

        realigned += 1;
        if (newPrice > oldPrice) up += 1;
        else down += 1;
        examples.push({
          id: row.id,
          name: row.name,
          oldPrice: round2(oldPrice),
          newPrice,
          target: round2(target),
          changePct: Math.round((newPrice / oldPrice - 1) * 10000) / 100,
        });
      }
    });

    if (rows.length < 40) break;
  }

  examples.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const report: RealignmentReport = {
    key: PARTIAL_RIGHTS_REALIGNMENT_KEY,
    status: "done",
    date,
    thresholdPct: Math.round(threshold * 10000) / 100,
    realigned,
    up,
    down,
    skippedHumanHeld: skipped,
    largest: examples.slice(0, 12),
    ranAt: new Date().toISOString(),
  };

  await sql(
    `insert into game_meta (key, value) values ($1, $2)
     on conflict (key) do nothing`,
    [PARTIAL_RIGHTS_REALIGNMENT_KEY, JSON.stringify(report)],
  );

  const { invalidateMarketCache } = await import("./market-cache");
  invalidateMarketCache();
  try {
    const { refreshDisplayedQuoteFields } = await import("./history-changes");
    await refreshDisplayedQuoteFields();
  } catch (error) {
    console.warn("[realign] quote refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.warn("[realign] recommendations rebuild failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { refreshPortfolioValues } = await import("./portfolio");
    await refreshPortfolioValues();
    const { refreshStandingsNow } = await import("./standings-refresh");
    await refreshStandingsNow("realignment-partial-rights");
  } catch (error) {
    console.warn("[realign] standings refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildIndexHistory } = await import("./exchange-index");
    await rebuildIndexHistory();
  } catch (error) {
    console.warn("[realign] index rebuild failed:", error instanceof Error ? error.message : String(error));
  }

  console.log(
    "[realign] " + PARTIAL_RIGHTS_REALIGNMENT_KEY + " realigned=" + realigned + " up=" + up + " down=" + down +
      " skippedHumanHeld=" + skipped!.length,
  );
  return report;
}

export const YOUNG_FEE_REALIGNMENT_KEY = "price_realign_young_fee_veteran_v1";

/**
 * One-time realignment after the older-player blend and slower young-player fee decay.
 * Same threshold, single-factor history rescale, human-holder exclusion and derived-data refresh.
 */
export async function runYoungFeeRealignmentOnce(now = new Date()): Promise<RealignmentReport> {
  const { withBackgroundJob } = await import("./job-lock");
  const job = await withBackgroundJob("price-realignment-young-fee-veteran", () => realignYoungFeeUnlocked(now));
  if (!job.ran) return { key: YOUNG_FEE_REALIGNMENT_KEY, status: "skipped-lock" };
  return job.value ?? { key: YOUNG_FEE_REALIGNMENT_KEY, status: "skipped-lock" };
}

async function realignYoungFeeUnlocked(now: Date): Promise<RealignmentReport> {
  const done = await sql<{ value: string }>("select value from game_meta where key = $1", [YOUNG_FEE_REALIGNMENT_KEY]);
  if (done.length > 0) {
    try {
      return { ...(JSON.parse(done[0]!.value) as RealignmentReport), status: "already-done" };
    } catch {
      return { key: YOUNG_FEE_REALIGNMENT_KEY, status: "already-done" };
    }
  }

  const date = dayKeyInZone(now);
  // Never consume this one-time pass against targets published without damping.
  const damped = await sql(
    "select 1 from price_history where price_date = $1::date and jsonb_typeof(factors) = 'object' and factors ? 'availabilityModel' and (factors->'availabilityModel') ? 'feeCapApplied' limit 1",
    [date],
  );
  if (damped.length === 0) {
    console.warn("[realign] young-fee-veteran deferred: current valuations have no injury-aware availability data");
    return { key: YOUNG_FEE_REALIGNMENT_KEY, status: "skipped-lock" };
  }
  const threshold = realignmentGapThreshold();
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  const examples: RealignmentExample[] = [];
  const skipped: RealignmentReport["skippedHumanHeld"] = [];
  let realigned = 0;
  let up = 0;
  let down = 0;
  let cursor = "";

  for (;;) {
    const rows = await sql<Candidate>(
      `select p.id, coalesce(p.short_name, p.name) as name, p.current_price, p.target_price,
              exists (
                select 1 from holdings h
                join users u on u.id = h.user_id
                where h.player_id = p.id and h.shares > 0
                  and coalesce(u.is_bot, false) = false
                  and coalesce(u.is_house, false) = false
              ) as human_held
       from players p
       where p.id > $1
         and p.active = true
         and p.merged_into is null
         and p.price_valued = true
         and p.current_price > 0
         and p.target_price is not null
         and p.league_id = any($2::int[])
         and abs(p.target_price / greatest(p.current_price, 0.5) - 1) > $3::numeric
         and not exists (
           select 1 from price_history r
           where r.player_id = p.id
             and jsonb_typeof(r.factors) = 'object'
             and r.factors ? 'realignmentYoungFee'
         )
       order by p.id
       limit 40`,
      [cursor, leagues, threshold],
    );
    if (rows.length === 0) break;
    cursor = rows[rows.length - 1]!.id;

    const batch = rows.filter((row) => {
      if (!row.human_held) return true;
      skipped!.push({
        id: row.id,
        name: row.name,
        price: asNumber(row.current_price),
        target: asNumber(row.target_price),
      });
      return false;
    });
    if (batch.length === 0) {
      if (rows.length < 40) break;
      continue;
    }

    await withTransaction(async (tx) => {
      await tx.query("select pg_advisory_xact_lock(7272745)");
      for (const row of batch) {
        const oldPrice = asNumber(row.current_price);
        const target = asNumber(row.target_price);
        const newPrice = round2(Math.max(0.5, target));
        if (!(oldPrice > 0) || !(newPrice > 0) || Math.abs(newPrice - oldPrice) < 0.005) continue;
        const factor = newPrice / oldPrice;
        const marker = {
          date,
          oldPrice: round2(oldPrice),
          newPrice,
          targetPrice: round2(target),
          factor: Math.round(factor * 1e8) / 1e8,
          key: YOUNG_FEE_REALIGNMENT_KEY,
        };

        await tx.query(
          `update price_reconstruction
           set price = round(price * $2::numeric, 4)
           where player_id = $1`,
          [row.id, factor],
        );
        await tx.query(
          `update price_history
           set price = round(price * $3::numeric, 4)
           where player_id = $1 and price_date < $2::date`,
          [row.id, date, factor],
        );

        const existing = await tx.query<{ factors: unknown; origin: string }>(
          "select factors, origin from price_history where player_id = $1 and price_date = $2::date",
          [row.id, date],
        );
        const priorFactors =
          existing.rows[0]?.factors && typeof existing.rows[0].factors === "object" && !Array.isArray(existing.rows[0].factors)
            ? (existing.rows[0].factors as Record<string, unknown>)
            : {};
        const factors = {
          ...priorFactors,
          realignment: marker,
          realignmentYoungFee: marker,
          dailyGapFraction: MODEL_META.dailyGapFraction,
        };
        if (existing.rows.length > 0) {
          await tx.query(
            `update price_history
             set price = $3, change_pct = 0, factors = $4::jsonb
             where player_id = $1 and price_date = $2::date`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        } else {
          await tx.query(
            `insert into price_history (player_id, price_date, price, change_pct, factors, origin)
             values ($1, $2::date, $3, 0, $4::jsonb, 'daily')`,
            [row.id, date, newPrice, JSON.stringify(factors)],
          );
        }

        await tx.query(
          `update players
           set current_price = $2,
               prev_price = $2,
               change_pct = 0,
               price_updated_at = now()
           where id = $1`,
          [row.id, newPrice],
        );

        realigned += 1;
        if (newPrice > oldPrice) up += 1;
        else down += 1;
        examples.push({
          id: row.id,
          name: row.name,
          oldPrice: round2(oldPrice),
          newPrice,
          target: round2(target),
          changePct: Math.round((newPrice / oldPrice - 1) * 10000) / 100,
        });
      }
    });

    if (rows.length < 40) break;
  }

  examples.sort((a, b) => Math.abs(b.changePct) - Math.abs(a.changePct));
  const report: RealignmentReport = {
    key: YOUNG_FEE_REALIGNMENT_KEY,
    status: "done",
    date,
    thresholdPct: Math.round(threshold * 10000) / 100,
    realigned,
    up,
    down,
    skippedHumanHeld: skipped,
    largest: examples.slice(0, 12),
    ranAt: new Date().toISOString(),
  };

  await sql(
    `insert into game_meta (key, value) values ($1, $2)
     on conflict (key) do nothing`,
    [YOUNG_FEE_REALIGNMENT_KEY, JSON.stringify(report)],
  );

  const { invalidateMarketCache } = await import("./market-cache");
  invalidateMarketCache();
  try {
    const { refreshDisplayedQuoteFields } = await import("./history-changes");
    await refreshDisplayedQuoteFields();
  } catch (error) {
    console.warn("[realign] quote refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildRecommendations } = await import("./recommendations");
    await rebuildRecommendations();
  } catch (error) {
    console.warn("[realign] recommendations rebuild failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { refreshPortfolioValues } = await import("./portfolio");
    await refreshPortfolioValues();
    const { refreshStandingsNow } = await import("./standings-refresh");
    await refreshStandingsNow("realignment-young-fee-veteran");
  } catch (error) {
    console.warn("[realign] standings refresh failed:", error instanceof Error ? error.message : String(error));
  }
  try {
    const { rebuildIndexHistory } = await import("./exchange-index");
    await rebuildIndexHistory();
  } catch (error) {
    console.warn("[realign] index rebuild failed:", error instanceof Error ? error.message : String(error));
  }

  console.log(
    "[realign] " + YOUNG_FEE_REALIGNMENT_KEY + " realigned=" + realigned + " up=" + up + " down=" + down +
      " skippedHumanHeld=" + skipped!.length,
  );
  return report;
}

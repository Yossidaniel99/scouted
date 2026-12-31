import { asNumber, sql } from "./db";
import { visibleLeagues } from "./club-meta";
import { extraLeaguesEnabled } from "./extra-leagues-flag";
import { MODEL_META, stepDailyPrice } from "./valuation";

// changePct is stored to 2 decimals. Only a legacy price below the floor could
// exceed the daily cap; put any such outlier into a final overflow bucket.
const OVERFLOW = 10001;

function accumulator() {
  return {
    histogram: new Uint32Array(OVERFLOW + 1),
    nonzero: new Uint32Array(OVERFLOW + 1),
    count: 0,
    unchanged: 0,
    up: 0,
    down: 0,
    cappedUp: 0,
    cappedDown: 0,
    buckets: { unchanged: 0, underHalfPct: 0, fromHalfTo2Pct: 0, from2To5Pct: 0, from5ToCap: 0, capped: 0 },
    sum: 0,
  };
}
type Acc = ReturnType<typeof accumulator>;

function add(acc: Acc, move: ReturnType<typeof stepDailyPrice>) {
  const pct = move.changePct;
  const abs = Math.abs(pct);
  const index = Math.min(OVERFLOW, Math.round(abs * 100));
  acc.histogram[index]! += 1;
  acc.count += 1;
  acc.sum += abs;
  if (pct === 0) acc.unchanged += 1;
  else {
    acc.nonzero[index]! += 1;
    if (pct > 0) acc.up += 1;
    else acc.down += 1;
  }
  if (move.capped) {
    if (move.rawNextPrice > move.dailyPrice) acc.cappedUp += 1;
    else acc.cappedDown += 1;
    acc.buckets.capped += 1;
  } else if (pct === 0) acc.buckets.unchanged += 1;
  else if (abs < 0.5) acc.buckets.underHalfPct += 1;
  else if (abs < 2) acc.buckets.fromHalfTo2Pct += 1;
  else if (abs <= 5) acc.buckets.from2To5Pct += 1;
  else acc.buckets.from5ToCap += 1;
}

function quantile(h: Uint32Array, count: number, q: number): number | null {
  if (count === 0) return null;
  const rank = Math.floor((count - 1) * q);
  let seen = 0;
  for (let i = 0; i < h.length; i += 1) {
    seen += h[i]!;
    if (seen > rank) return i / 100;
  }
  return null;
}

function summarize(acc: Acc) {
  const spread = (h: Uint32Array, n: number) => ({
    p10: quantile(h, n, 0.1),
    p25: quantile(h, n, 0.25),
    median: quantile(h, n, 0.5),
    p75: quantile(h, n, 0.75),
    p90: quantile(h, n, 0.9),
    p95: quantile(h, n, 0.95),
    max: quantile(h, n, 1),
  });
  return {
    count: acc.count,
    unchanged: acc.unchanged,
    up: acc.up,
    down: acc.down,
    capped: acc.cappedUp + acc.cappedDown,
    cappedUp: acc.cappedUp,
    cappedDown: acc.cappedDown,
    meanAbsMovePct: acc.count ? Math.round((acc.sum / acc.count) * 100) / 100 : null,
    absMovePct: spread(acc.histogram, acc.count),
    nonzeroAbsMovePct: spread(acc.nonzero, acc.count - acc.unchanged),
    buckets: acc.buckets,
  };
}

type Row = {
  id: string;
  name: string;
  current_price: string | number;
  target_price: string | number;
  change_pct: string | number | null;
  rebase_pending: boolean;
};

/** Read-only next-day simulation, holding each player's current model target fixed. */
export async function simulateNextDailyMoves() {
  const oldRule = accumulator();
  const newRule = accumulator();
  const alternatives = [0.1, 0.15, 0.2, 0.25, 0.3].map((fraction) => ({ fraction, capped: 0 }));
  const examples: Record<string, unknown>[] = [];
  const picked = new Set<string>();
  const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
  let cursor = "";
  let pendingResets = 0;
  const BATCH = 200;

  for (;;) {
    const rows = await sql<Row>(
      `select id, coalesce(short_name, name) as name, current_price, target_price, change_pct, rebase_pending
       from players
       where id > $1 and active = true and merged_into is null and price_valued = true
         and current_price > 0 and target_price is not null and league_id = any($2::int[])
       order by id
       limit $3`,
      [cursor, leagues, BATCH],
    );
    for (const row of rows) {
      if (row.rebase_pending) {
        pendingResets += 1;
        continue;
      }
      const price = asNumber(row.current_price);
      const target = asNumber(row.target_price);
      const oldMove = stepDailyPrice(price, target, { legacy: true });
      const newMove = stepDailyPrice(price, target);
      add(oldRule, oldMove);
      add(newRule, newMove);
      const gap = (Math.max(0.5, target) - Math.max(0.5, price)) / Math.max(0.5, price);
      for (const alt of alternatives) {
        if (Math.abs(gap * alt.fraction) > MODEL_META.dailyMoveCapPct / 100) alt.capped += 1;
      }
      const category =
        row.id === "p-342230" ? "stankovic" :
        newMove.capped && gap < 0 ? "capped down" :
        newMove.capped && gap > 0 ? "capped up" :
        oldMove.capped && gap > 0 ? "uncapped up" :
        oldMove.capped && gap < 0 ? "uncapped down" :
        !oldMove.capped && Math.abs(gap) >= 0.02 ? "moderate" : null;
      if (category && !picked.has(category)) {
        picked.add(category);
        examples.push({ category, id: row.id, name: row.name, price, target, todayChangePct: asNumber(row.change_pct), oldRule: oldMove, newRule: newMove });
      }
    }
    if (rows.length < BATCH) break;
    cursor = rows[rows.length - 1]!.id;
  }
  return {
    generatedAt: new Date().toISOString(),
    note: "Read-only simulation assuming model targets stay unchanged. Pending resets are excluded.",
    dailyGapFraction: MODEL_META.dailyGapFraction,
    dailySnapGapPct: MODEL_META.dailySnapGapPct,
    dailyMoveCapPct: MODEL_META.dailyMoveCapPct,
    pendingResets,
    oldRule: summarize(oldRule),
    newRule: summarize(newRule),
    alternativeFractions: alternatives,
    examples,
  };
}

const cache = globalThis as typeof globalThis & {
  priceMoveSimulation?: { at: number; value: ReturnType<typeof simulateNextDailyMoves> };
};

export function cachedNextDailyMoveSimulation() {
  const now = Date.now();
  const existing = cache.priceMoveSimulation;
  if (existing && now - existing.at < 60_000) return existing.value;
  const value = simulateNextDailyMoves().catch((error) => {
    cache.priceMoveSimulation = undefined;
    throw error;
  });
  cache.priceMoveSimulation = { at: now, value };
  return value;
}

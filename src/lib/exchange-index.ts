import { asNumber, sql, withTransaction, type Queryable } from "./db";
import { visibleLeagues } from "./club-meta";
import { extraLeaguesEnabled } from "./extra-leagues-flag";

function visibleLeagueIds(): number[] {
  return visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
}
import { round2 } from "./format";
import { invalidateMarketCache, readMarketCache, writeMarketCache } from "./market-cache";

export const INDEX_METHOD = "equal_weight_chain";
export const INDEX_REBASE_LEVEL = 100;
export const PLAY_MONEY_RESET_AT_KEY = "play_money_reset_at";

export type PriceMap = Map<string, number>;

export type IndexPoint = {
  date: string;
  level: number;
  dailyReturnPct: number;
  constituentCount: number;
};

export type IndexSnapshot = {
  level: number;
  rebaseDate: string | null;
  latestDate: string | null;
  returnPct: number;
  series: IndexPoint[];
  method: typeof INDEX_METHOD;
};

export function chainEqualWeight(
  prevLevel: number,
  prevPrices: PriceMap,
  currPrices: PriceMap,
): { level: number; dailyReturnPct: number; count: number } {
  let sum = 0;
  let count = 0;
  for (const [playerId, prev] of prevPrices) {
    const curr = currPrices.get(playerId);
    if (curr == null || !(prev > 0) || !(curr > 0)) continue;
    sum += curr / prev;
    count += 1;
  }
  if (count === 0) {
    return { level: prevLevel, dailyReturnPct: 0, count: 0 };
  }
  const ratio = sum / count;
  return {
    level: prevLevel * ratio,
    dailyReturnPct: (ratio - 1) * 100,
    count,
  };
}

export function indexReturnPct(startLevel: number, endLevel: number): number {
  if (!(startLevel > 0) || !(endLevel > 0)) return 0;
  return round2((endLevel / startLevel - 1) * 100);
}

export function vsIndex(
  userReturnPct: number,
  indexReturnValue: number,
): { deltaPct: number; beating: boolean } {
  const deltaPct = round2(userReturnPct - indexReturnValue);
  return { deltaPct, beating: deltaPct > 0 };
}

function dateOnly(value: string | Date): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

async function indexBaselineDate(): Promise<string | null> {
  const rows = await sql<{ value: string }>(
    "select value from game_meta where key = $1",
    [PLAY_MONEY_RESET_AT_KEY],
  ).catch(() => []);
  const raw = rows[0]?.value?.trim();
  return raw ? dateOnly(raw) : null;
}

function laterDate(a: string, b: string | null): string {
  if (!b) return a;
  return a >= b ? a : b;
}

async function queryPricesForDate(db: Queryable, date: string): Promise<PriceMap> {
  const rows = (
    await db.query<{ player_id: string; price: string | number }>(
      `select h.player_id, h.price
       from price_history h
       join players p on p.id = h.player_id
       where h.price_date = $1::date
         and p.merged_into is null
         and p.price_valued = true
         and p.league_id = any($2::int[])
         and h.price > 0`,
      [date, visibleLeagueIds()],
    )
  ).rows;
  return new Map(rows.map((row) => [row.player_id, asNumber(row.price)]));
}

async function loadLivePrices(): Promise<PriceMap> {
  const rows = await sql<{ id: string; current_price: string | number }>(
    `select id, current_price
     from players
     where merged_into is null
       and price_valued = true
       and active = true
       and current_price > 0
       and league_id = any($1::int[])`,
    [visibleLeagueIds()],
  );
  return new Map(rows.map((row) => [row.id, asNumber(row.current_price)]));
}

async function historyDates(): Promise<string[]> {
  const rows = await sql<{ price_date: string | Date }>(
    `select distinct h.price_date
     from price_history h
     where exists (
       select 1 from players p
       where p.id = h.player_id
         and p.merged_into is null
         and p.price_valued = true
     )
     order by h.price_date asc`,
  );
  const dates = rows.map((row) => dateOnly(row.price_date));
  const baseline = await indexBaselineDate();
  return baseline ? dates.filter((date) => date >= baseline) : dates;
}

async function writeIndexPoint(
  date: string,
  level: number,
  dailyReturnPct: number,
  constituentCount: number,
): Promise<void> {
  await sql(
    `insert into index_history (index_date, level, daily_return_pct, constituent_count, method)
     values ($1::date, $2, $3, $4, $5)
     on conflict (index_date) do update set
       level = excluded.level,
       daily_return_pct = excluded.daily_return_pct,
       constituent_count = excluded.constituent_count,
       method = excluded.method,
       recorded_at = now()`,
    [date, level, dailyReturnPct, constituentCount, INDEX_METHOD],
  );
}

export async function rebuildIndexHistory(): Promise<IndexSnapshot> {
  invalidateMarketCache();
  const dates = await historyDates();
  if (dates.length === 0) {
    const live = await loadLivePrices();
    if (live.size === 0) return emptySnapshot();
    const today = new Date().toISOString().slice(0, 10);
    await writeIndexPoint(today, INDEX_REBASE_LEVEL, 0, live.size);
    return readIndexSnapshot();
  }

  await withTransaction(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(7272746)");
    await tx.query("delete from index_history");
    let prevPrices = await queryPricesForDate(tx, dates[0]!);
    let level = INDEX_REBASE_LEVEL;
    await tx.query(
      `insert into index_history (index_date, level, daily_return_pct, constituent_count, method)
       values ($1::date, $2, 0, $3, $4)
       on conflict (index_date) do update set
         level = excluded.level,
         daily_return_pct = excluded.daily_return_pct,
         constituent_count = excluded.constituent_count,
         method = excluded.method,
         recorded_at = now()`,
      [dates[0], level, prevPrices.size, INDEX_METHOD],
    );
    for (let i = 1; i < dates.length; i += 1) {
      const currPrices = await queryPricesForDate(tx, dates[i]!);
      const step = chainEqualWeight(level, prevPrices, currPrices);
      level = step.level;
      await tx.query(
        `insert into index_history (index_date, level, daily_return_pct, constituent_count, method)
         values ($1::date, $2, $3, $4, $5)
         on conflict (index_date) do update set
           level = excluded.level,
           daily_return_pct = excluded.daily_return_pct,
           constituent_count = excluded.constituent_count,
           method = excluded.method,
           recorded_at = now()`,
        [dates[i], level, step.dailyReturnPct, step.count, INDEX_METHOD],
      );
      prevPrices = currPrices;
    }
  });

  return readIndexSnapshot();
}

export async function refreshIndexHistory(): Promise<IndexSnapshot> {
  invalidateMarketCache();
  const existing = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from index_history",
  ).catch(() => [{ cnt: 0 }]);
  if (asNumber(existing[0]?.cnt ?? 0) === 0) {
    return rebuildIndexHistory();
  }

  const dates = await historyDates();
  if (dates.length === 0) return readIndexSnapshot();

  const stored = await sql<{ index_date: string | Date; level: string | number }>(
    "select index_date, level from index_history order by index_date asc",
  );
  const storedDates = stored.map((row) => dateOnly(row.index_date));
  const storedSet = new Set(storedDates);
  const baseline = await indexBaselineDate();
  if (baseline && storedDates[0] && storedDates[0] < baseline) {
    return rebuildIndexHistory();
  }
  if (dates.some((date) => !storedSet.has(date) && storedDates[0] && date < storedDates[0]!)) {
    return rebuildIndexHistory();
  }

  const missing = dates.filter((date) => !storedSet.has(date));
  const latest = dates[dates.length - 1]!;
  if (missing.length === 0 && storedSet.has(latest)) {
    return readIndexSnapshot();
  }

  for (let i = 0; i < dates.length; i += 1) {
    const date = dates[i]!;
    if (i === 0) {
      if (!storedSet.has(date)) {
        const prices = await loadPricesForDate(date);
        await writeIndexPoint(date, INDEX_REBASE_LEVEL, 0, prices.size);
      }
      continue;
    }
    const prevDate = dates[i - 1]!;
    const needsWrite = !storedSet.has(date) || date === latest;
    if (!needsWrite) continue;
    const prevLevelRows = await sql<{ level: string | number }>(
      "select level from index_history where index_date = $1::date",
      [prevDate],
    );
    const prevLevel = asNumber(prevLevelRows[0]?.level ?? INDEX_REBASE_LEVEL);
    const step = chainEqualWeight(
      prevLevel,
      await loadPricesForDate(prevDate),
      await loadPricesForDate(date),
    );
    await writeIndexPoint(date, step.level, step.dailyReturnPct, step.count);
  }

  return readIndexSnapshot();
}

async function loadPricesForDate(date: string): Promise<PriceMap> {
  const rows = await sql<{ player_id: string; price: string | number }>(
    `select h.player_id, h.price
     from price_history h
     join players p on p.id = h.player_id
     where h.price_date = $1::date
       and p.merged_into is null
       and p.price_valued = true
       and p.league_id = any($2::int[])
       and h.price > 0`,
    [date, visibleLeagueIds()],
  );
  return new Map(rows.map((row) => [row.player_id, asNumber(row.price)]));
}

export async function readIndexSnapshot(): Promise<IndexSnapshot> {
  const cached = readMarketCache<IndexSnapshot>("index-snapshot");
  if (cached) return cached;
  const rows = await sql<{
    index_date: string | Date;
    level: string | number;
    daily_return_pct: string | number;
    constituent_count: number | string;
  }>(
    `select index_date, level, daily_return_pct, constituent_count
     from index_history
     order by index_date asc`,
  ).catch(() => []);

  if (rows.length === 0) return emptySnapshot();

  const series: IndexPoint[] = rows.map((row) => ({
    date: dateOnly(row.index_date),
    level: asNumber(row.level),
    dailyReturnPct: asNumber(row.daily_return_pct),
    constituentCount: asNumber(row.constituent_count),
  }));

  const last = series[series.length - 1]!;
  const livePrices = await loadLivePrices();
  const lastStoredPrices = await loadPricesForDate(last.date);
  const today = new Date().toISOString().slice(0, 10);
  let level = last.level;
  let latestDate = last.date;
  const chartSeries = series.map((point) => ({ ...point, level: round2(point.level) }));
  if (livePrices.size > 0 && lastStoredPrices.size > 0) {
    const liveStep = chainEqualWeight(last.level, lastStoredPrices, livePrices);
    if (liveStep.count > 0) {
      level = liveStep.level;
      latestDate = today;
      const livePoint = {
        date: today,
        level: round2(level),
        dailyReturnPct: liveStep.dailyReturnPct,
        constituentCount: liveStep.count,
      };
      if (chartSeries[chartSeries.length - 1]?.date === today) {
        chartSeries[chartSeries.length - 1] = livePoint;
      } else {
        chartSeries.push(livePoint);
      }
    }
  }
  if (chartSeries.length === 1) {
    chartSeries.push({
      ...chartSeries[0]!,
      date: today,
    });
  }

  return writeMarketCache("index-snapshot", {
    level: round2(level),
    rebaseDate: series[0]!.date,
    latestDate,
    returnPct: indexReturnPct(INDEX_REBASE_LEVEL, level),
    series: chartSeries,
    method: INDEX_METHOD,
  }, 15_000);
}

export async function indexLevelOnOrBefore(date: string): Promise<number | null> {
  const rows = await sql<{ level: string | number }>(
    `select level from index_history
     where index_date <= $1::date
     order by index_date desc
     limit 1`,
    [date],
  ).catch(() => []);
  if (rows[0]) return asNumber(rows[0].level);
  const first = await sql<{ level: string | number }>(
    "select level from index_history order by index_date asc limit 1",
  ).catch(() => []);
  return first[0] ? asNumber(first[0].level) : null;
}

export async function userVsIndex(input: {
  startedAt: string | Date;
  userReturnPct: number;
}): Promise<{
  indexReturnPct: number;
  userReturnPct: number;
  deltaPct: number;
  beating: boolean;
  startDate: string;
} | null> {
  const snapshot = await readIndexSnapshot();
  if (!snapshot.rebaseDate) return null;
  const startDate = laterDate(dateOnly(input.startedAt), snapshot.rebaseDate);
  // Rebase-day members share the published index baseline of 100, not the
  // already-moved level stored later that same day.
  const startLevel =
    startDate <= snapshot.rebaseDate
      ? INDEX_REBASE_LEVEL
      : ((await indexLevelOnOrBefore(startDate)) ?? INDEX_REBASE_LEVEL);
  const indexRet =
    startDate <= snapshot.rebaseDate
      ? snapshot.returnPct
      : indexReturnPct(startLevel, snapshot.level);
  const compared = vsIndex(input.userReturnPct, indexRet);
  return {
    indexReturnPct: indexRet,
    userReturnPct: round2(input.userReturnPct),
    deltaPct: compared.deltaPct,
    beating: compared.beating,
    startDate,
  };
}

function emptySnapshot(): IndexSnapshot {
  return {
    level: INDEX_REBASE_LEVEL,
    rebaseDate: null,
    latestDate: null,
    returnPct: 0,
    series: [],
    method: INDEX_METHOD,
  };
}

export async function ensureIndexHistory(): Promise<IndexSnapshot> {
  try {
    return await refreshIndexHistory();
  } catch (error) {
    console.warn(
      `[index] refresh failed: ${error instanceof Error ? error.message : "unknown error"}`,
    );
    return readIndexSnapshot();
  }
}

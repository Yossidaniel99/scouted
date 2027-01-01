import { countedApiFootballFetch } from "./api-football-client";
import {
  canSpendApiFootball,
  remainingApiFootballBudget,
} from "./api-football-usage";
import {
  careerBackfillBudget,
  compareBackfillPriority,
  shouldContinueCareerDrain,
} from "./career-backfill-budget";
import { rebuildCareerValuesForPlayer } from "./career-store";
import { parseTransferFeeMillions } from "./career-value";
import { transferDestinationRejected } from "./transfer-guard";
import { TRADEABLE_LEAGUE_BY_ID } from "./club-meta";
import { asNumber, sql } from "./db";
import { withBackgroundJob } from "./job-lock";
import { yieldIfHeapHigh } from "./memory";
import { apiFootballKey } from "./football";
import { sleep } from "./pool";

type ApiEnvelope<T> = {
  response?: T;
  errors?: Record<string, string> | string[];
};

type PlayerSeasonItem = {
  player?: { id?: number };
  statistics?: Array<{
    team?: { id?: number; name?: string };
    league?: { id?: number; name?: string; season?: number };
    games?: {
      appearences?: number | null;
      minutes?: number | null;
      rating?: string | number | null;
    };
    goals?: { total?: number | null; assists?: number | null };
  }>;
};

type TransferItem = {
  transfers?: Array<{
    date?: string;
    type?: string;
    teams?: {
      in?: { id?: number; name?: string };
      out?: { id?: number; name?: string };
    };
  }>;
};

type StandingLeague = {
  league?: {
    standings?: Array<Array<{
      rank?: number;
      team?: { id?: number };
      points?: number;
      all?: { played?: number };
    }>>;
  };
};

async function backfillGet<T>(path: string, budgetLeft: { n: number }): Promise<ApiEnvelope<T> | null> {
  const key = apiFootballKey();
  if (!key) return null;
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    if (budgetLeft.n < 1) return null;
    if (!(await canSpendApiFootball(1))) return null;
    budgetLeft.n -= 1;
    try {
      const response = await countedApiFootballFetch(path, 18_000);
      if (!response) return null;
      if (response.status === 429) {
        lastError = new Error(`API-Football ${path} HTTP 429`);
        await sleep(15_000 * (attempt + 1));
        continue;
      }
      if (!response.ok) {
        throw new Error(`API-Football ${path} HTTP ${response.status}`);
      }
      return (await response.json()) as ApiEnvelope<T>;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error("fetch failed");
      if (attempt < 3 && /timeout|fetch failed|HTTP 5/i.test(lastError.message)) {
        await sleep(800 * (attempt + 1));
        continue;
      }
      throw lastError;
    }
  }
  throw lastError ?? new Error(`API-Football ${path} failed`);
}

async function ensureQueue(): Promise<void> {
  await sql(`
    insert into career_backfill_state (player_id, api_player_id, status)
    select id, api_player_id, 'pending'
    from players
    where merged_into is null
      and api_player_id is not null
      and active = true
    on conflict (player_id) do nothing
  `);
}

async function nextPlayers(limit: number): Promise<Array<{
  player_id: string;
  api_player_id: number;
  status: string;
  seasons: number[] | string;
  seasons_fetched: number[] | string;
  transfers_fetched: boolean;
  price: number;
  volume: number;
}>> {
  const rows = await sql<{
    player_id: string;
    api_player_id: number;
    status: string;
    seasons: number[] | string;
    seasons_fetched: number[] | string;
    transfers_fetched: boolean;
    current_price: string | number;
    traded_volume_7d: string | number;
  }>(
    `select s.player_id, s.api_player_id, s.status, s.seasons, s.seasons_fetched, s.transfers_fetched,
            p.current_price, p.traded_volume_7d
     from career_backfill_state s
     join players p on p.id = s.player_id
     where s.status in ('pending', 'in_progress', 'error')
     order by case when s.status = 'error' then 1 else 0 end,
              p.current_price desc, p.traded_volume_7d desc, p.id asc
     limit $1`,
    [Math.max(limit * 3, limit)],
  );
  return rows
    .map((row) => ({
      player_id: row.player_id,
      api_player_id: row.api_player_id,
      status: row.status,
      seasons: row.seasons,
      seasons_fetched: row.seasons_fetched,
      transfers_fetched: row.transfers_fetched,
      price: asNumber(row.current_price),
      volume: asNumber(row.traded_volume_7d),
    }))
    .sort((a, b) =>
      compareBackfillPriority(
        { price: a.price, volume7d: a.volume, id: a.player_id },
        { price: b.price, volume7d: b.volume, id: b.player_id },
      ),
    )
    .slice(0, limit);
}

function asIntArray(value: number[] | string | null | undefined): number[] {
  if (Array.isArray(value)) return value.map(Number).filter(Number.isFinite);
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      if (Array.isArray(parsed)) return parsed.map(Number).filter(Number.isFinite);
    } catch {
      return value
        .replace(/[{}]/g, "")
        .split(",")
        .map((part) => Number(part.trim()))
        .filter(Number.isFinite);
    }
  }
  return [];
}

async function storedSeasons(apiPlayerId: number): Promise<Set<number>> {
  const rows = await sql<{ season: number }>(
    "select distinct season from player_career_season_stats where api_player_id = $1 and minutes > 0",
    [apiPlayerId],
  );
  return new Set(rows.map((row) => row.season));
}

async function ensureStandings(
  leagueId: number,
  season: number,
  budgetLeft: { n: number },
): Promise<void> {
  if (!TRADEABLE_LEAGUE_BY_ID.has(leagueId)) return;
  const existing = await sql<{ n: string | number }>(
    "select count(*) as n from historical_standings where league_id = $1 and season = $2",
    [leagueId, season],
  );
  if (asNumber(existing[0]?.n ?? 0) > 0) return;
  const data = await backfillGet<StandingLeague[]>(
    `/standings?league=${leagueId}&season=${season}`,
    budgetLeft,
  );
  if (!data) return;
  const groups = data.response?.[0]?.league?.standings ?? [];
  const entries = groups.flat();
  const teamCount = entries.length || null;
  for (const entry of entries) {
    const teamId = entry.team?.id;
    if (!teamId) continue;
    await sql(
      `insert into historical_standings
         (league_id, season, team_id, standing_rank, points, played, team_count)
       values ($1, $2, $3, $4, $5, $6, $7)
       on conflict (league_id, season, team_id) do nothing`,
      [
        leagueId,
        season,
        teamId,
        entry.rank ?? null,
        entry.points ?? null,
        entry.all?.played ?? null,
        teamCount,
      ],
    );
  }
}

async function storeSeasonStats(apiPlayerId: number, season: number, item: PlayerSeasonItem | undefined): Promise<number[]> {
  const leagues: number[] = [];
  for (const stat of item?.statistics ?? []) {
    const leagueId = stat.league?.id ?? 0;
    const teamId = stat.team?.id ?? 0;
    const minutes = Number(stat.games?.minutes ?? 0) || 0;
    const ratingRaw = stat.games?.rating;
    const ratingNum = ratingRaw != null && ratingRaw !== "" ? Number(ratingRaw) : null;
    await sql(
      `insert into player_career_season_stats (
         api_player_id, season, league_id, team_id, league_name, team_name,
         appearances, minutes, rating, goals, assists, source, fetched_at
       ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'API-Football', now())
       on conflict (api_player_id, season, league_id, team_id) do update set
         appearances = excluded.appearances,
         minutes = excluded.minutes,
         rating = excluded.rating,
         goals = excluded.goals,
         assists = excluded.assists,
         league_name = excluded.league_name,
         team_name = excluded.team_name,
         fetched_at = now()`,
      [
        apiPlayerId,
        season,
        leagueId,
        teamId,
        stat.league?.name ?? null,
        stat.team?.name ?? null,
        Number(stat.games?.appearences ?? 0) || 0,
        minutes,
        ratingNum != null && Number.isFinite(ratingNum) && ratingNum > 0
          ? Math.round(ratingNum * 100) / 100
          : null,
        Number(stat.goals?.total ?? 0) || 0,
        Number(stat.goals?.assists ?? 0) || 0,
      ],
    );
    if (leagueId) leagues.push(leagueId);
  }
  return leagues;
}

async function storeTransfers(apiPlayerId: number, item: TransferItem | undefined): Promise<void> {
  for (const transfer of item?.transfers ?? []) {
    const date = transfer.date?.slice(0, 10);
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const feeText = transfer.type?.trim() || null;
    const toTeamId = transfer.teams?.in?.id ?? 0;
    const toTeam = transfer.teams?.in?.name ?? null;
    const playerName = await sql<{ name: string }>("select name from players where api_player_id = $1 limit 1", [apiPlayerId]);
    const known = toTeamId
      ? await sql<{ api_team_id: number }>("select api_team_id from teams where api_team_id = $1", [toTeamId])
      : [];
    if (
      transferDestinationRejected({
        toTeamId,
        toTeam,
        playerName: playerName[0]?.name ?? null,
        knownTeamIds: new Set(known.map((row) => row.api_team_id)),
      })
    ) {
      continue;
    }
    await sql(
      `insert into player_transfers (
         api_player_id, transfer_date, from_team_id, from_team, to_team_id, to_team, fee_text, fee_millions
       ) values ($1, $2::date, $3, $4, $5, $6, $7, $8)
       on conflict (api_player_id, transfer_date, from_team_id, to_team_id) do update set
         fee_text = excluded.fee_text,
         fee_millions = excluded.fee_millions,
         from_team = excluded.from_team,
         to_team = excluded.to_team,
         fetched_at = now()`,
      [
        apiPlayerId,
        date,
        transfer.teams?.out?.id ?? 0,
        transfer.teams?.out?.name ?? null,
        transfer.teams?.in?.id ?? 0,
        transfer.teams?.in?.name ?? null,
        feeText,
        parseTransferFeeMillions(feeText),
      ],
    );
  }
}

async function processPlayer(
  row: {
    player_id: string;
    api_player_id: number;
    seasons: number[] | string;
    seasons_fetched: number[] | string;
    transfers_fetched: boolean;
  },
  budgetLeft: { n: number },
): Promise<void> {
  await sql(
    "update career_backfill_state set status = 'in_progress', updated_at = now(), last_error = null where player_id = $1",
    [row.player_id],
  );

  let seasons = asIntArray(row.seasons);
  if (seasons.length === 0) {
    const data = await backfillGet<number[]>(
      `/players/seasons?player=${row.api_player_id}`,
      budgetLeft,
    );
    if (!data) {
      await sql(
        "update career_backfill_state set status = 'pending', updated_at = now() where player_id = $1",
        [row.player_id],
      );
      return;
    }
    seasons = (data.response ?? []).map(Number).filter((season) => season >= 2000 && season <= new Date().getUTCFullYear());
    await sql(
      "update career_backfill_state set seasons = $2::int[], updated_at = now() where player_id = $1",
      [row.player_id, seasons],
    );
    if (seasons.length === 0) {
      await sql(
        `update career_backfill_state
         set status = 'skipped', transfers_fetched = true, updated_at = now(), last_error = null
         where player_id = $1`,
        [row.player_id],
      );
      return;
    }
  }

  const fetched = new Set(asIntArray(row.seasons_fetched));
  const already = await storedSeasons(row.api_player_id);
  for (const season of seasons) {
    if (fetched.has(season) || already.has(season)) {
      fetched.add(season);
      continue;
    }
    if (budgetLeft.n < 1) break;
    const data = await backfillGet<PlayerSeasonItem[]>(
      `/players?id=${row.api_player_id}&season=${season}`,
      budgetLeft,
    );
    if (!data) break;
    const item = data.response?.find((entry) => entry.player?.id === row.api_player_id) ?? data.response?.[0];
    const leagues = await storeSeasonStats(row.api_player_id, season, item);
    for (const leagueId of leagues) {
      if (budgetLeft.n < 1) break;
      await ensureStandings(leagueId, season, budgetLeft);
    }
    fetched.add(season);
    await sql(
      "update career_backfill_state set seasons_fetched = $2::int[], updated_at = now() where player_id = $1",
      [row.player_id, [...fetched]],
    );
  }

  let transfersFetched = row.transfers_fetched;
  if (!transfersFetched && budgetLeft.n >= 1 && fetched.size >= seasons.length) {
    const data = await backfillGet<TransferItem[]>(
      `/transfers?player=${row.api_player_id}`,
      budgetLeft,
    );
    if (data) {
      const item = data.response?.find((entry) => (entry as { player?: { id?: number } }).player?.id === row.api_player_id)
        ?? data.response?.[0];
      await storeTransfers(row.api_player_id, item);
      transfersFetched = true;
      await sql(
        "update career_backfill_state set transfers_fetched = true, updated_at = now() where player_id = $1",
        [row.player_id],
      );
    }
  }

  const complete = seasons.length > 0 && seasons.every((season) => fetched.has(season)) && transfersFetched;
  if (complete) {
    await rebuildCareerValuesForPlayer(row.player_id);
    await sql(
      `update career_backfill_state
       set status = 'complete', seasons_fetched = $2::int[], transfers_fetched = true, updated_at = now()
       where player_id = $1`,
      [row.player_id, [...fetched]],
    );
  } else {
    await sql(
      `update career_backfill_state
       set status = 'in_progress', seasons_fetched = $2::int[], transfers_fetched = $3, updated_at = now()
       where player_id = $1`,
      [row.player_id, [...fetched], transfersFetched],
    );
    if (fetched.size > 0) await rebuildCareerValuesForPlayer(row.player_id);
  }
}

export async function runCareerBackfillSlice(
  maxPlayers = 250,
): Promise<{ spentBudget: number; processed: number; remainingBudget: number }> {
  if (!apiFootballKey()) {
    return { spentBudget: 0, processed: 0, remainingBudget: 0 };
  }
  await ensureQueue();
  const remaining = await remainingApiFootballBudget();
  const budgetLeft = { n: careerBackfillBudget(remaining) };
  const start = budgetLeft.n;
  if (budgetLeft.n < 1) {
    return { spentBudget: 0, processed: 0, remainingBudget: remaining };
  }

  const players = await nextPlayers(maxPlayers);
  let processed = 0;
  for (const player of players) {
    if (budgetLeft.n < 1) break;
    try {
      await processPlayer(player, budgetLeft);
      processed += 1;
    } catch (error) {
      await sql(
        `update career_backfill_state
         set status = 'error', last_error = $2, updated_at = now()
         where player_id = $1`,
        [player.player_id, error instanceof Error ? error.message : "unknown error"],
      );
    }
  }

  return {
    spentBudget: start - budgetLeft.n,
    processed,
    remainingBudget: await remainingApiFootballBudget(),
  };
}

type DrainResult = {
  spentBudget: number;
  processed: number;
  remainingBudget: number;
  pending: number;
};

type DrainRuntime = {
  running: boolean;
  lastReason: string | null;
  lastStartedAt: string | null;
  lastFinishedAt: string | null;
  lastSpentBudget: number;
  lastProcessed: number;
};

let drainRunning: Promise<DrainResult> | null = null;
const drainRuntime: DrainRuntime = {
  running: false,
  lastReason: null,
  lastStartedAt: null,
  lastFinishedAt: null,
  lastSpentBudget: 0,
  lastProcessed: 0,
};

/**
 * Keep taking backfill slices until the queue is done or the daily budget
 * falls to the refresh reserve. Safe to call on boot: a second caller waits
 * for the in-flight drain instead of starting a parallel one.
 */
export function drainCareerBackfill(reason = "drain"): Promise<DrainResult> {
  if (drainRunning) return drainRunning;
  drainRuntime.running = true;
  drainRuntime.lastReason = reason;
  drainRuntime.lastStartedAt = new Date().toISOString();
  drainRunning = (async () => {
    let spentBudget = 0;
    let processed = 0;
    let remainingBudget = 0;
    let finished = false;
    // Lock each slice separately so a long backfill does not block live refreshes.
    for (let step = 0; step < 500; step += 1) {
      let acquired = false;
      let stop = false;
      for (let attempt = 0; attempt < 3 && !acquired; attempt += 1) {
        const job = await withBackgroundJob(`career:${reason}`, async () => {
            if (await yieldIfHeapHigh(`career:${reason}`)) {
              console.warn(`[career] drain yielded (${reason}): heap guard`);
              return true;
            }
            const { bulkWritesPaused } = await import("./storage-guard");
            if (await bulkWritesPaused()) {
              console.warn(`[career] drain paused (${reason}): database disk guard`);
              return true;
            }
            const slice = await runCareerBackfillSlice(400);
            spentBudget += slice.spentBudget;
            processed += slice.processed;
            remainingBudget = slice.remainingBudget;
            const progress = await careerBackfillProgress();
            if (
              !shouldContinueCareerDrain({
                pending: progress.pending,
                processed: slice.processed,
                spentBudget: slice.spentBudget,
              })
            ) {
              console.log(
                `[career] drain stop (${reason}): pending=${progress.pending}, spent=${spentBudget}`,
              );
              return true;
            }
            return false;
        });
        acquired = job.ran;
        stop = job.value === true;
        if (!acquired && attempt < 2) await new Promise((resolve) => setTimeout(resolve, 2000));
      }
      if (!acquired) {
        console.log(`[career] drain skipped (${reason}): another process holds the backfill lock`);
        finished = true;
        break;
      }
      if (stop) {
        finished = true;
        break;
      }
    }
    if (!finished) {
      const progress = await careerBackfillProgress();
      console.log(
        `[career] drain paused (${reason}): step cap reached, pending=${progress.pending}, spent=${spentBudget}`,
      );
    }
    const progress = await careerBackfillProgress();
    drainRuntime.lastSpentBudget = spentBudget;
    drainRuntime.lastProcessed = processed;
    return { spentBudget, processed, remainingBudget, pending: progress.pending };
  })().finally(() => {
    drainRunning = null;
    drainRuntime.running = false;
    drainRuntime.lastFinishedAt = new Date().toISOString();
  });
  return drainRunning;
}

/** Start the drain without blocking refresh scheduling or HTTP requests. */
export function startCareerBackfillDrain(reason = "drain"): void {
  void drainCareerBackfill(reason).catch((error: unknown) => {
    console.warn(
      `[career] drain failed (${reason}): ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  });
}

export function careerBackfillRuntime(): DrainRuntime {
  return { ...drainRuntime, running: drainRunning != null };
}

export async function careerBackfillProgress(): Promise<{
  total: number;
  complete: number;
  pending: number;
  inProgress: number;
  error: number;
  skipped: number;
}> {
  const rows = await sql<{ status: string; cnt: string | number }>(
    "select status, count(*) as cnt from career_backfill_state group by status",
  ).catch(() => []);
  let total = 0;
  let complete = 0;
  let pending = 0;
  let inProgress = 0;
  let error = 0;
  let skipped = 0;
  for (const row of rows) {
    const n = asNumber(row.cnt);
    total += n;
    if (row.status === "complete" || row.status === "skipped") complete += n;
    else pending += n;
    if (row.status === "in_progress") inProgress += n;
    if (row.status === "error") error += n;
    if (row.status === "skipped") skipped += n;
  }
  return { total, complete, pending, inProgress, error, skipped };
}

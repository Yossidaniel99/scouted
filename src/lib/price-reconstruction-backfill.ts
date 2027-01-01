import { countedApiFootballFetch } from "./api-football-client";
import { startedFromSubstitute } from "./player-lineups";
import { canSpendApiFootball, remainingApiFootballBudget } from "./api-football-usage";
import { SYNC_LEAGUES } from "./club-meta";
import { asNumber, sql } from "./db";
import { withBackgroundJob } from "./job-lock";
import { yieldIfHeapHigh } from "./memory";
import { apiFootballKey } from "./football";
import { europeanSeasonYear } from "./league-season";
import { mapPool, sleep } from "./pool";
import {
  reconstructionBackfillBudget,
  shouldContinueReconstructionDrain,
} from "./price-reconstruction-budget";
import { reconstructionWindow } from "./price-reconstruction";
import {
  ensureReconstructionQueue,
  markReconstructionPendingIfDataGrew,
  reconstructPendingPlayers,
  reconstructionProgress,
} from "./price-reconstruction-store";

type ApiEnvelope<T> = {
  response?: T;
};

type ApiFixtureItem = {
  fixture?: { id?: number; date?: string; status?: { short?: string } };
  league?: { id?: number; name?: string; season?: number };
  teams?: {
    home?: { id?: number; name?: string };
    away?: { id?: number; name?: string };
  };
  goals?: { home?: number | null; away?: number | null };
};

type ApiFixturePlayersTeam = {
  team?: { id?: number };
  players?: Array<{
    player?: { id?: number };
    statistics?: Array<{
      games?: { minutes?: number | null; rating?: string | number | null; substitute?: boolean | null };
      goals?: { total?: number | null; assists?: number | null };
      cards?: { yellow?: number | null; red?: number | null };
    }>;
  }>;
};

type ApiInjuryItem = {
  player?: { id?: number; type?: string; reason?: string };
  fixture?: { id?: number; date?: string };
  team?: { id?: number; name?: string };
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
        lastError = new Error(`licensed feed ${path} HTTP 429`);
        await sleep(15_000 * (attempt + 1));
        continue;
      }
      if (!response.ok) throw new Error(`licensed feed ${path} HTTP ${response.status}`);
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
  throw lastError ?? new Error(`licensed feed ${path} failed`);
}

function seasonsForWindow(asOf: string): number[] {
  const window = reconstructionWindow(asOf);
  const seasons = new Set<number>();
  seasons.add(europeanSeasonYear(new Date(`${window.start}T12:00:00Z`)));
  seasons.add(europeanSeasonYear(new Date(`${window.end}T12:00:00Z`)));
  seasons.add(europeanSeasonYear(new Date(`${asOf}T12:00:00Z`)));
  return [...seasons].sort();
}

async function ensureLeagueSeasonRows(asOf: string): Promise<void> {
  const seasons = seasonsForWindow(asOf);
  for (const league of SYNC_LEAGUES) {
    for (const season of seasons) {
      await sql(
        `insert into fixture_history_backfill (league_id, season)
         values ($1, $2)
         on conflict (league_id, season) do nothing`,
        [league.id, season],
      );
    }
  }
}

async function listMissingFixtures(budgetLeft: { n: number }, asOf: string): Promise<number> {
  const window = reconstructionWindow(asOf);
  const pending = await sql<{ league_id: number; season: number }>(
    `select league_id, season
     from fixture_history_backfill
     where fixtures_listed = false
     order by season asc, league_id asc`,
  );
  let listed = 0;
  for (const row of pending) {
    if (budgetLeft.n < 1) break;
    const data = await backfillGet<ApiFixtureItem[]>(
      `/fixtures?league=${row.league_id}&season=${row.season}`,
      budgetLeft,
    );
    if (!data) break;
    const league = SYNC_LEAGUES.find((item) => item.id === row.league_id);
    for (const item of data.response ?? []) {
      const fId = item.fixture?.id;
      const homeId = item.teams?.home?.id;
      const awayId = item.teams?.away?.id;
      const homeName = item.teams?.home?.name?.trim();
      const awayName = item.teams?.away?.name?.trim();
      const status = item.fixture?.status?.short?.trim() || "NS";
      if (!fId || !homeId || !awayId || !homeName || !awayName) continue;
      const kickoffIso = item.fixture?.date ?? null;
      const matchDate = kickoffIso ? kickoffIso.slice(0, 10) : null;
      if (matchDate && (matchDate < window.start || matchDate > asOf)) {
        // Keep listing the full season so standings reconstruction has earlier results,
        // but skip storing fixtures far outside a small cushion around the window.
        if (matchDate < `${row.season}-07-01` || matchDate > `${row.season + 1}-06-30`) continue;
      }
      await sql(
        `insert into fixtures (
           api_fixture_id, league_id, league_name, season, kickoff_at, match_date,
           status, home_team_id, home_team_name, away_team_id, away_team_name,
           home_goals, away_goals, updated_at
         ) values ($1, $2, $3, $4, $5::timestamptz, $6::date, $7, $8, $9, $10, $11, $12, $13, now())
         on conflict (api_fixture_id) do update set
           kickoff_at = excluded.kickoff_at,
           match_date = excluded.match_date,
           status = excluded.status,
           home_goals = excluded.home_goals,
           away_goals = excluded.away_goals,
           season = excluded.season,
           updated_at = now()`,
        [
          fId,
          row.league_id,
          league?.name ?? item.league?.name ?? "",
          row.season,
          kickoffIso,
          matchDate,
          status,
          homeId,
          homeName,
          awayId,
          awayName,
          item.goals?.home ?? null,
          item.goals?.away ?? null,
        ],
      );
    }
    await sql(
      `update fixture_history_backfill
       set fixtures_listed = true, last_error = null, updated_at = now()
       where league_id = $1 and season = $2`,
      [row.league_id, row.season],
    );
    listed += 1;
  }
  return listed;
}

async function fetchMissingFixturePlayers(budgetLeft: { n: number }, asOf: string): Promise<number> {
  if (budgetLeft.n < 1) return 0;
  const window = reconstructionWindow(asOf);
  const pending = await sql<{
    api_fixture_id: number;
    league_id: number;
    match_date: string | Date;
    home_team_id: number;
    home_team_name: string;
    away_team_id: number;
    away_team_name: string;
    home_goals: number | null;
    away_goals: number | null;
  }>(
    `select api_fixture_id, league_id, match_date, home_team_id, home_team_name,
            away_team_id, away_team_name, home_goals, away_goals
     from fixtures
     where status in ('FT', 'AET', 'PEN')
       and players_fetched = false
       and match_date is not null
       and match_date >= $1::date
       and match_date <= $2::date
       and league_id = any($3::int[])
     order by match_date desc, api_fixture_id desc
     limit $4`,
    [window.start, asOf, SYNC_LEAGUES.map((league) => league.id), Math.min(120, budgetLeft.n)],
  );

  let fetched = 0;
  await mapPool(pending, 3, async (fx) => {
    if (budgetLeft.n < 1) return;
    const data = await backfillGet<ApiFixturePlayersTeam[]>(
      `/fixtures/players?fixture=${fx.api_fixture_id}`,
      budgetLeft,
    );
    if (!data) return;
    const matchDate =
      fx.match_date instanceof Date ? fx.match_date.toISOString().slice(0, 10) : String(fx.match_date).slice(0, 10);
    const score =
      fx.home_goals != null && fx.away_goals != null ? ` (${fx.home_goals}-${fx.away_goals})` : "";
    const fixtureLabel = `${fx.home_team_name} vs ${fx.away_team_name}${score}`;
    for (const teamBlock of data.response ?? []) {
      const teamId = teamBlock.team?.id ?? 0;
      const opponentName = teamId === fx.home_team_id ? fx.away_team_name : fx.home_team_name;
      for (const entry of teamBlock.players ?? []) {
        const apiPid = entry.player?.id;
        if (!apiPid) continue;
        const st = entry.statistics?.[0];
        const minsRaw = st?.games?.minutes;
        const minutes = typeof minsRaw === "number" && Number.isFinite(minsRaw) ? minsRaw : null;
        const played = minutes != null && minutes > 0;
        const ratingRaw = st?.games?.rating;
        const ratingNum =
          ratingRaw != null && ratingRaw !== "" && ratingRaw !== "–" ? Number(ratingRaw) : null;
        const rating =
          played && ratingNum != null && Number.isFinite(ratingNum) && ratingNum > 0
            ? Math.round(ratingNum * 100) / 100
            : null;
        await sql(
          `insert into player_match_stats (
             api_fixture_id, api_player_id, api_team_id, match_date, league_id,
             opponent_name, fixture_label, minutes, rating, goals, assists,
             yellow_cards, red_cards, played, source, started
           ) values ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, 'licensed-feed', $15)
           on conflict (api_fixture_id, api_player_id) do update
             set started = coalesce(excluded.started, player_match_stats.started)`,
          [
            fx.api_fixture_id,
            apiPid,
            teamId,
            matchDate,
            fx.league_id,
            opponentName,
            fixtureLabel,
            minutes,
            rating,
            Number(st?.goals?.total ?? 0) || 0,
            Number(st?.goals?.assists ?? 0) || 0,
            Number(st?.cards?.yellow ?? 0) || 0,
            Number(st?.cards?.red ?? 0) || 0,
            played,
            startedFromSubstitute(st?.games?.substitute),
          ],
        );
      }
    }
    await sql(
      "update fixtures set players_fetched = true, players_fetched_at = now() where api_fixture_id = $1",
      [fx.api_fixture_id],
    );
    fetched += 1;
  });

  await sql(`
    update player_match_stats s
    set player_id = p.id
    from players p
    where s.player_id is null and p.api_player_id = s.api_player_id
  `);
  return fetched;
}

async function fetchMissingInjuries(budgetLeft: { n: number }): Promise<number> {
  const pending = await sql<{ league_id: number; season: number }>(
    `select league_id, season from fixture_history_backfill
     where injuries_fetched = false
     order by season asc, league_id asc`,
  );
  let fetched = 0;
  for (const row of pending) {
    if (budgetLeft.n < 1) break;
    const data = await backfillGet<ApiInjuryItem[]>(
      `/injuries?league=${row.league_id}&season=${row.season}`,
      budgetLeft,
    );
    if (!data) break;
    for (const item of data.response ?? []) {
      const apiPid = item.player?.id;
      const date = item.fixture?.date?.slice(0, 10);
      if (!apiPid || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
      await sql(
        `insert into player_injury_events
           (api_player_id, league_id, injury_date, fixture_id, reason, injury_type)
         values ($1, $2, $3::date, $4, $5, $6)
         on conflict (api_player_id, league_id, injury_date, fixture_id) do nothing`,
        [
          apiPid,
          row.league_id,
          date,
          item.fixture?.id ?? 0,
          item.player?.reason ?? null,
          item.player?.type ?? null,
        ],
      );
    }
    await sql(
      `update fixture_history_backfill
       set injuries_fetched = true, updated_at = now()
       where league_id = $1 and season = $2`,
      [row.league_id, row.season],
    );
    fetched += 1;
  }
  return fetched;
}

async function fetchMissingStandings(budgetLeft: { n: number }): Promise<number> {
  const pending = await sql<{ league_id: number; season: number }>(
    `select league_id, season from fixture_history_backfill
     where standings_fetched = false
     order by season asc, league_id asc`,
  );
  let fetched = 0;
  for (const row of pending) {
    const existing = await sql<{ n: string | number }>(
      "select count(*) as n from historical_standings where league_id = $1 and season = $2",
      [row.league_id, row.season],
    );
    if (asNumber(existing[0]?.n ?? 0) > 0) {
      await sql(
        `update fixture_history_backfill
         set standings_fetched = true, updated_at = now()
         where league_id = $1 and season = $2`,
        [row.league_id, row.season],
      );
      continue;
    }
    if (budgetLeft.n < 1) break;
    const data = await backfillGet<StandingLeague[]>(
      `/standings?league=${row.league_id}&season=${row.season}`,
      budgetLeft,
    );
    if (!data) break;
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
          row.league_id,
          row.season,
          teamId,
          entry.rank ?? null,
          entry.points ?? null,
          entry.all?.played ?? null,
          teamCount,
        ],
      );
    }
    await sql(
      `update fixture_history_backfill
       set standings_fetched = true, updated_at = now()
       where league_id = $1 and season = $2`,
      [row.league_id, row.season],
    );
    fetched += 1;
  }
  return fetched;
}

async function fixtureWorkRemaining(asOf: string): Promise<number> {
  const window = reconstructionWindow(asOf);
  const [lists, fixtures] = await Promise.all([
    sql<{ n: string | number }>(
      "select count(*) as n from fixture_history_backfill where fixtures_listed = false or injuries_fetched = false or standings_fetched = false",
    ),
    sql<{ n: string | number }>(
      `select count(*) as n from fixtures
       where status in ('FT', 'AET', 'PEN')
         and players_fetched = false
         and match_date >= $1::date
         and match_date <= $2::date
         and league_id = any($3::int[])`,
      [window.start, asOf, SYNC_LEAGUES.map((league) => league.id)],
    ),
  ]);
  return asNumber(lists[0]?.n ?? 0) + asNumber(fixtures[0]?.n ?? 0);
}

export async function runReconstructionSlice(asOf = new Date().toISOString().slice(0, 10)): Promise<{
  spentBudget: number;
  processed: number;
  remainingBudget: number;
}> {
  if (!apiFootballKey()) {
    await ensureReconstructionQueue();
    const processed = await reconstructPendingPlayers(40);
    return { spentBudget: 0, processed, remainingBudget: 0 };
  }
  await ensureReconstructionQueue();
  await ensureLeagueSeasonRows(asOf);
  const remaining = await remainingApiFootballBudget();
  const budgetLeft = { n: reconstructionBackfillBudget(remaining) };
  const start = budgetLeft.n;
  let processed = 0;
  if (budgetLeft.n >= 1) {
    processed += await listMissingFixtures(budgetLeft, asOf);
    processed += await fetchMissingStandings(budgetLeft);
    processed += await fetchMissingInjuries(budgetLeft);
    processed += await fetchMissingFixturePlayers(budgetLeft, asOf);
  }
  const fixturesLeft = await fixtureWorkRemaining(asOf);
  if (fixturesLeft === 0) {
    const meta = await sql<{ rebuilt_after_fixtures: boolean }>(
      "select rebuilt_after_fixtures from price_reconstruction_meta where singleton = true",
    ).catch(() => []);
    if (!meta[0]?.rebuilt_after_fixtures) {
      await sql(
        "update price_reconstruction_state set status = 'pending', updated_at = now() where status = 'complete'",
      );
      await sql(
        "update price_reconstruction_meta set rebuilt_after_fixtures = true, updated_at = now() where singleton = true",
      );
    }
    // Finish an in-flight rebuild before requeueing players with newer match
    // rows. Requeueing during the rebuild kept sending the same high-priced
    // players back to the front of the queue.
    const rebuild = await reconstructionProgress();
    if (rebuild.pending === 0 && rebuild.error === 0) {
      await markReconstructionPendingIfDataGrew();
    }
    processed += await reconstructPendingPlayers(120);
  } else {
    // Reconstruct from whatever real data is already stored so charts can fill
    // in before the fixture drain finishes. A later pass recomputes the series.
    processed += await reconstructPendingPlayers(40);
  }
  await sql(
    `update price_reconstruction_meta
     set last_drain_at = now(), fixtures_pending = $1, players_pending = $2, updated_at = now()
     where singleton = true`,
    [fixturesLeft, (await reconstructionProgress()).pending],
  );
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

export function drainPriceReconstruction(reason = "drain"): Promise<DrainResult> {
  if (drainRunning) return drainRunning;
  drainRuntime.running = true;
  drainRuntime.lastReason = reason;
  drainRuntime.lastStartedAt = new Date().toISOString();
  drainRunning = (async () => {
    let spentBudget = 0;
    let processed = 0;
    let remainingBudget = 0;
    const asOf = new Date().toISOString().slice(0, 10);
    let finished = false;
    // Acquire the shared lock per slice so scheduled and post-match refreshes
    // can run between reconstruction batches.
    for (let step = 0; step < 400; step += 1) {
      let acquired = false;
      let stop = false;
      for (let attempt = 0; attempt < 3 && !acquired; attempt += 1) {
        const job = await withBackgroundJob(`reconstruction:${reason}`, async () => {
          if (await yieldIfHeapHigh(`reconstruction:${reason}`)) {
            console.warn(`[reconstruction] drain yielded (${reason}): heap guard`);
            return true;
          }
          const { bulkWritesPaused } = await import("./storage-guard");
          if (await bulkWritesPaused()) {
            console.warn(`[reconstruction] drain paused (${reason}): database disk guard`);
            return true;
          }
          const slice = await runReconstructionSlice(asOf);
          spentBudget += slice.spentBudget;
          processed += slice.processed;
          remainingBudget = slice.remainingBudget;
          const progress = await reconstructionProgress();
          const pendingFixtures = await fixtureWorkRemaining(asOf);
          console.log(
            `[reconstruction] drain progress (${reason}): step=${step + 1}, players=${progress.complete}/${progress.total} complete, pending=${progress.pending}, errors=${progress.error}, fixturesPending=${pendingFixtures}, spent=${spentBudget}`,
          );
          if (
            !shouldContinueReconstructionDrain({
              pendingFixtures,
              pendingPlayers: progress.pending,
              processed: slice.processed,
              spentBudget: slice.spentBudget,
            })
          ) {
            console.log(
              `[reconstruction] drain stop (${reason}): fixtures=${pendingFixtures}, players=${progress.pending}, spent=${spentBudget}`,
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
        console.log(`[reconstruction] drain skipped (${reason}): another process holds the lock`);
        finished = true;
        break;
      }
      if (stop) {
        finished = true;
        break;
      }
    }
    if (!finished) {
      console.log(`[reconstruction] drain paused (${reason}): step cap reached, spent=${spentBudget}`);
    }
    const progress = await reconstructionProgress();
    drainRuntime.lastSpentBudget = spentBudget;
    drainRuntime.lastProcessed = processed;
    return {
      spentBudget,
      processed,
      remainingBudget,
      pending: progress.pending + progress.fixturesPending,
    };
  })().finally(() => {
    drainRunning = null;
    drainRuntime.running = false;
    drainRuntime.lastFinishedAt = new Date().toISOString();
  });
  return drainRunning;
}

export function startPriceReconstructionDrain(reason = "drain"): void {
  void drainPriceReconstruction(reason).catch((error: unknown) => {
    console.warn(
      `[reconstruction] drain failed (${reason}): ${
        error instanceof Error ? error.message : "unknown error"
      }`,
    );
  });
}

export function reconstructionBackfillRuntime(): DrainRuntime {
  return { ...drainRuntime, running: drainRunning != null };
}

import {
  API_FOOTBALL_RESERVE,
  apiFootballDailyCap,
  apiFootballRequestsToday,
  remainingApiFootballBudget,
} from "@/lib/api-football-usage";
import { asNumber, sql } from "@/lib/db";
import { isMediaEnabled } from "@/lib/media-flag";
import { careerBackfillProgress, careerBackfillRuntime } from "@/lib/career-backfill";
import { CAREER_BACKFILL_DAILY_OPS_RESERVE, careerBackfillBudget } from "@/lib/career-backfill-budget";
import { reconstructionBackfillRuntime } from "@/lib/price-reconstruction-backfill";
import { reconstructionProgress } from "@/lib/price-reconstruction-store";
import {
  RECONSTRUCTION_DAILY_OPS_RESERVE,
  reconstructionBackfillBudget,
} from "@/lib/price-reconstruction-budget";
import { ensureRefreshLoop } from "@/lib/refresh";
import { extraLeaguesEnabled } from "@/lib/extra-leagues-flag";
import { SYNC_LEAGUES, visibleLeagues } from "@/lib/club-meta";
import { calibrationSummary, readCalibrationReport } from "@/lib/league-calibration";
import { healthStatusFromFixturesSync } from "@/lib/refresh-decision";
import { providerApiFootballUsage } from "@/lib/api-football-usage";
import { readUniverseSyncState } from "@/lib/universe-sync";
import { readDatabaseStorage } from "@/lib/storage-guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  ensureRefreshLoop();
  const url = new URL(request.url);
  if (url.searchParams.get("ageAudit") === "1") {
    const { socialApiToken, socialRequestAuthorized } = await import("@/lib/social/auth");
    if (!socialApiToken()) {
      return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    }
    if (!socialRequestAuthorized(request)) {
      return new Response("Forbidden", { status: 403, headers: { "cache-control": "no-store" } });
    }
    try {
      const { dayKeyInZone } = await import("@/lib/day-key");
      const { resolvePlayerAge } = await import("@/lib/player-age");
      const today = dayKeyInZone(new Date());
      const leagues = visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
      const rows = await sql<{
        id: string; birth_date: string | null; stored_age: number | null;
      }>(
        "select p.id, p.name, p.club, p.league_id, p.position_group, p.season_minutes, " +
        "p.birth_date::text as birth_date, p.age as stored_age, " +
        "p.model_value::float8 as model_value, p.target_price::float8 as target_price, " +
        "p.price_factors -> 'modelComponents' as components, " +
        "(p.price_factors ->> 'formFactor')::float8 as form_factor, " +
        "(p.price_factors ->> 'newsFactor')::float8 as news_factor, " +
        "p.price_factors -> 'unusedSeason' as unused_season " +
        "from players p where p.active = true and p.merged_into is null and p.price_valued = true " +
        "and p.league_id = any($1::int[]) order by p.id",
        [leagues],
      );
      return Response.json({
        date: today,
        rows: rows.map((row) => {
          const { birth_date, stored_age, ...rest } = row;
          return { ...rest, age: resolvePlayerAge({ birthDate: birth_date, storedAge: stored_age, asOfDate: today }) };
        }),
      }, { headers: { "cache-control": "no-store" } });
    } catch (error) {
      console.error("[healthz] age audit failed", error);
      return Response.json({ status: "error", message: "Age audit failed" }, { status: 500 });
    }
  }
  if (url.searchParams.get("clubAudit") === "1") {
    const { socialApiToken, socialRequestAuthorized } = await import("@/lib/social/auth");
    if (!socialApiToken()) {
      return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    }
    if (!socialRequestAuthorized(request)) {
      return new Response("Forbidden", { status: 403, headers: { "cache-control": "no-store" } });
    }
    try {
      const { readClubLineupAudit } = await import("@/lib/club-lineup-repair");
      return Response.json(await readClubLineupAudit(), { headers: { "cache-control": "no-store" } });
    } catch (error) {
      console.error("[healthz] club audit failed", error);
      return Response.json({ status: "error", message: "Club audit failed" }, { status: 500 });
    }
  }
  if (url.searchParams.get("dampingAudit") === "1") {
    const { socialApiToken, socialRequestAuthorized } = await import("@/lib/social/auth");
    if (!socialApiToken()) {
      return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    }
    if (!socialRequestAuthorized(request)) {
      return new Response("Forbidden", { status: 403, headers: { "cache-control": "no-store" } });
    }
    try {
      const { readUnusedSeasonDampingAudit } = await import("@/lib/unused-season-damping");
      return Response.json(await readUnusedSeasonDampingAudit(), { headers: { "cache-control": "no-store" } });
    } catch (error) {
      console.error("[healthz] damping audit failed", error);
      return Response.json({ status: "error", message: "Damping audit failed" }, { status: 500 });
    }
  }
  if (url.searchParams.get("simulate") === "1") {
    const { socialApiToken, socialRequestAuthorized } = await import("@/lib/social/auth");
    if (!socialApiToken()) {
      return new Response("Not found", { status: 404, headers: { "cache-control": "no-store" } });
    }
    if (!socialRequestAuthorized(request)) {
      return new Response("Forbidden", { status: 403, headers: { "cache-control": "no-store" } });
    }
    try {
      const { cachedNextDailyMoveSimulation } = await import("@/lib/price-move-simulation");
      const { readRealignmentReport } = await import("@/lib/price-realignment");
      const simulation = await cachedNextDailyMoveSimulation();
      const realignment = await readRealignmentReport().catch(() => null);
      const { sql } = await import("@/lib/db");
      const dampedRows = await sql<{ value: string }>(
        "select value from game_meta where key = 'price_realign_damped_targets_v1'",
      );
      const dampedRealignment = dampedRows[0] ? JSON.parse(dampedRows[0].value) : null;
      const correctedRows = await sql<{ value: string }>(
        "select value from game_meta where key = 'price_realign_corrected_data_v1'",
      );
      const correctedDataRealignment = correctedRows[0] ? JSON.parse(correctedRows[0].value) : null;
      const { readDataRepairState } = await import("@/lib/data-repair");
      const dataRepair = await readDataRepairState().catch(() => null);
      const injuryRows = await sql<{ value: string }>(
        "select value from game_meta where key = 'price_realign_injury_fee_v1'",
      );
      const injuryFeeRealignment = injuryRows[0] ? JSON.parse(injuryRows[0].value) : null;
      const tightenedRows = await sql<{ value: string }>(
        "select value from game_meta where key = 'price_realign_injury_tightened_v1'",
      );
      const tightenedRealignment = tightenedRows[0] ? JSON.parse(tightenedRows[0].value) : null;
      const feeWeightRows = await sql<{ value: string }>(
        "select value from game_meta where key = 'price_realign_fee_weight_v1'",
      );
      const feeWeightRealignment = feeWeightRows[0] ? JSON.parse(feeWeightRows[0].value) : null;
      const curatedRows = await sql<{ value: string }>(
        "select value from game_meta where key = 'price_realign_curated_fees_v1'",
      );
      const curatedFeesRealignment = curatedRows[0] ? JSON.parse(curatedRows[0].value) : null;
      const curatedFeeRows = await sql<{ api_player_id: number; transfer_date: string; fee_millions: string; source_name: string; source_url: string; source_date: string }>(
        "select api_player_id, transfer_date::text, fee_millions::text, source_name, source_url, source_date::text, rights_pct::text from curated_transfer_fees order by api_player_id",
      ).catch(() => []);
      curatedFeesRealignment && Object.assign(curatedFeesRealignment, { curatedFees: curatedFeeRows });
      const youngFeeRows = await sql<{ value: string }>(
        "select value from game_meta where key = 'price_realign_young_fee_veteran_v1'",
      );
      const youngFeeRealignment = youngFeeRows[0] ? JSON.parse(youngFeeRows[0].value) : null;
      const partialRightsRows = await sql<{ value: string }>(
        "select value from game_meta where key = 'price_realign_partial_rights_v1'",
      );
      const partialRightsRealignment = partialRightsRows[0] ? JSON.parse(partialRightsRows[0].value) : null;
      const curated3Rows = await sql<{ value: string }>(
        "select value from game_meta where key = 'price_realign_curated_fees_v3'",
      );
      const curatedFees3Realignment = curated3Rows[0] ? JSON.parse(curated3Rows[0].value) : null;
      const curated2Rows = await sql<{ value: string }>(
        "select value from game_meta where key = 'price_realign_curated_fees_v2'",
      );
      const curatedFees2Realignment = curated2Rows[0] ? JSON.parse(curated2Rows[0].value) : null;
      const availabilityRows = await sql<{ via: string | null; unavailable: string | null; fee: string | null; reported: string | null; n: string | number }>(
        "select factors->'availabilityModel'->>'via' as via, factors->'availabilityModel'->>'unavailable' as unavailable, " +
          "case when factors->'availabilityModel'->'fee' is null or factors->'availabilityModel'->>'fee' is null then 'no' else 'yes' end as fee, " +
          "factors->'availabilityModel'->'fee'->>'reported' as reported, count(*) as n " +
          "from price_history where price_date = (select max(price_date) from price_history) and jsonb_typeof(factors) = 'object' and factors ? 'availabilityModel' " +
          "group by 1, 2, 3, 4",
      ).catch(() => []);
      const availabilitySummary = availabilityRows.map((row) => ({
        via: row.via, unavailable: row.unavailable, fee: row.fee, reported: row.reported, n: Number(row.n),
      }));
      const floorRows = await sql<{ n: string | number }>(
        "select count(*) as n from price_history where price_date = (select max(price_date) from price_history) and jsonb_typeof(factors) = 'object' and factors->'unusedSeason'->>'substantialFloor' = 'true'",
      );
      return Response.json({ ...simulation, realignment, dampedRealignment, correctedDataRealignment, dataRepair, substantialFloorCount: Number(floorRows[0]?.n ?? 0), injuryFeeRealignment, tightenedRealignment, feeWeightRealignment, curatedFeesRealignment, curatedFees2Realignment, curatedFees3Realignment, partialRightsRealignment, youngFeeRealignment, availabilitySummary }, {
        headers: { "cache-control": "no-store" },
      });
    } catch (error) {
      console.error("[healthz] price move simulation failed", error);
      return Response.json({ status: "error", message: "Price move simulation failed" }, { status: 500 });
    }
  }
  let healthStatus: "ok" | "degraded" = "degraded";
  try {
    const syncStateForHealth = await readUniverseSyncState();
    healthStatus = healthStatusFromFixturesSync(
      syncStateForHealth?.last_fixtures_sync_at
        ? syncStateForHealth.last_fixtures_sync_at instanceof Date
          ? syncStateForHealth.last_fixtures_sync_at.toISOString()
          : String(syncStateForHealth.last_fixtures_sync_at)
        : null,
    );
  } catch {
    healthStatus = "degraded";
  }
  if (url.searchParams.get("details") !== "1") {
    return new Response(healthStatus, {
      status: 200,
      headers: { "cache-control": "no-store" },
    });
  }

  try {
    const [
      leagueCounts,
      statusCounts,
      teamCount,
      fixtureCounts,
      matchStatsCount,
      injuriesCount,
      syncState,
      dbSize,
      storage,
      apiUsed,
      apiRemaining,
      careerProgress,
      reconstruction,
    ] = await Promise.all([
      sql<{ league: string; league_id: number | null; cnt: string | number }>(
        "select league, league_id, count(*) as cnt from players where active = true and league_id = any($1::int[]) group by league, league_id order by cnt desc",
        [visibleLeagues(extraLeaguesEnabled()).map((league) => league.id)],
      ),
      sql<{ active: boolean; price_valued: boolean; cnt: string | number }>(
        "select active, price_valued, count(*) as cnt from players group by active, price_valued",
      ),
      sql<{ cnt: string | number }>("select count(*) as cnt from teams where active = true"),
      sql<{
        total: string | number;
        finished: string | number;
        fetched: string | number;
        pending: string | number;
      }>(`
        select
          count(*) as total,
          count(*) filter (where status in ('FT', 'AET', 'PEN')) as finished,
          count(*) filter (where players_fetched = true) as fetched,
          count(*) filter (where status in ('FT', 'AET', 'PEN') and players_fetched = false) as pending
        from fixtures
        where league_id = any($1::int[])
      `,
        [SYNC_LEAGUES.map((league) => league.id)],
      ),
      sql<{ cnt: string | number }>("select count(*) as cnt from player_match_stats"),
      sql<{ cnt: string | number }>("select count(*) as cnt from player_injuries"),
      sql<{
        last_squad_sync_at: string | Date | null;
        last_standings_sync_at: string | Date | null;
        last_fixtures_sync_at: string | Date | null;
        last_injuries_sync_at: string | Date | null;
      }>("select * from universe_sync_state where singleton = true"),
      sql<{ bytes: string | number; pretty: string }>(
        "select pg_database_size(current_database()) as bytes, pg_size_pretty(pg_database_size(current_database())) as pretty",
      ).catch(() => [{ bytes: 0, pretty: "unknown" }]),
      readDatabaseStorage().catch(() => null),
      apiFootballRequestsToday(),
      remainingApiFootballBudget(),
      careerBackfillProgress(),
      reconstructionProgress(),
    ]);

    const valuationRows = await sql<Record<string, string | number>>(
      "select " +
      "count(*) filter (where rebase_pending and merged_into is null) as pending_resets, " +
      "count(*) filter (where is_legacy_48 and api_player_id is not null) as legacy_linked, " +
      "count(*) filter (where is_legacy_48) as legacy_total, " +
      "count(*) filter (where merged_into is not null) as merged, " +
      "count(*) filter (where merged_into is null and target_price is not null and abs(current_price - target_price) > 0.011) as divergent " +
      "from players",
    );
    const unmatchedLegacy = await sql<{ id: string }>(
      "select id from players where is_legacy_48 = true and api_player_id is null order by id",
    );
    const mergedRemnants = await sql<{ cnt: string | number }>(
      "select (" +
      "(select count(*) from holdings h join players p on p.id=h.player_id where p.merged_into is not null) + " +
      "(select count(*) from trades t join players p on p.id=t.player_id where p.merged_into is not null) + " +
      "(select count(*) from price_history h join players p on p.id=h.player_id where p.merged_into is not null)" +
      ") as cnt",
    );
    const valuation = {
      ...Object.fromEntries(Object.entries(valuationRows[0] ?? {}).map(([k, v]) => [k, asNumber(v)])),
      unmatchedLegacy: unmatchedLegacy.map((r) => r.id),
      recordsOnMergedPlayers: asNumber(mergedRemnants[0]?.cnt ?? 0),
    };

    const mem = process.memoryUsage();
    const visibleLeagueIds = new Set(
      visibleLeagues(extraLeaguesEnabled()).map((league) => league.id),
    );
    const activePlayers = statusCounts
      .filter((r) => r.active)
      .reduce((s, r) => s + asNumber(r.cnt), 0);
    const inactivePlayers = statusCounts
      .filter((r) => !r.active)
      .reduce((s, r) => s + asNumber(r.cnt), 0);
    const valuedPlayers = statusCounts
      .filter((r) => r.price_valued)
      .reduce((s, r) => s + asNumber(r.cnt), 0);
    const unvaluedPlayers = statusCounts
      .filter((r) => !r.price_valued)
      .reduce((s, r) => s + asNumber(r.cnt), 0);

    return Response.json(
      {
        status: healthStatus,
        showMedia: isMediaEnabled(),
        valuation,
        players: {
          total: activePlayers + inactivePlayers,
          active: activePlayers,
          inactive: inactivePlayers,
          valued: valuedPlayers,
          unvalued: unvaluedPlayers,
          byLeague: leagueCounts
            .filter((r) => r.league_id != null && visibleLeagueIds.has(r.league_id))
            .map((r) => ({
              leagueId: r.league_id,
              league: r.league,
              count: asNumber(r.cnt),
            })),
        },
        teams: asNumber(teamCount[0]?.cnt ?? 0),
        fixtures: {
          total: asNumber(fixtureCounts[0]?.total ?? 0),
          finished: asNumber(fixtureCounts[0]?.finished ?? 0),
          playersFetched: asNumber(fixtureCounts[0]?.fetched ?? 0),
          playersPending: asNumber(fixtureCounts[0]?.pending ?? 0),
        },
        playerMatchStatsRows: asNumber(matchStatsCount[0]?.cnt ?? 0),
        playerInjuriesRows: asNumber(injuriesCount[0]?.cnt ?? 0),
        apiFootball: {
          dailyCap: apiFootballDailyCap(),
          globalReserve: API_FOOTBALL_RESERVE,
          requestsToday: apiUsed,
          remainingBudget: apiRemaining,
          provider: providerApiFootballUsage(),
        },
        careerBackfill: {
          ...careerProgress,
          opsReserve: CAREER_BACKFILL_DAILY_OPS_RESERVE,
          spendableNow: careerBackfillBudget(apiRemaining),
          ...careerBackfillRuntime(),
        },
        priceReconstruction: {
          ...reconstruction,
          opsReserve: RECONSTRUCTION_DAILY_OPS_RESERVE,
          spendableNow: reconstructionBackfillBudget(apiRemaining),
          ...reconstructionBackfillRuntime(),
        },
        db: {
          sizeBytes: asNumber(storage?.bytes ?? dbSize[0]?.bytes ?? 0),
          sizePretty: storage?.pretty ?? dbSize[0]?.pretty ?? "unknown",
          limitBytes: storage?.limitBytes ?? null,
          pauseBytes: storage?.pauseBytes ?? null,
          usedFraction: storage?.usedFraction ?? null,
          bulkWritesPaused: storage?.paused ?? false,
          largestTables: storage?.largestTables ?? [],
        },
        memory: {
          rssMb: Math.round(mem.rss / 1024 / 1024),
          heapUsedMb: Math.round(mem.heapUsed / 1024 / 1024),
        },
        extraLeaguesEnabled: extraLeaguesEnabled(),
        leagueCalibration: calibrationSummary(await readCalibrationReport()),
        syncState: syncState[0] ?? null,
      },
      { headers: { "cache-control": "no-store" } },
    );
  } catch (error) {
    return Response.json(
      { status: "error", message: error instanceof Error ? error.message : "unknown" },
      { status: 500, headers: { "cache-control": "no-store" } },
    );
  }
}

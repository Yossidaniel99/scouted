import { asNumber, sql } from "./db";
import { SYNC_LEAGUES, visibleLeagues } from "./club-meta";
import { extraLeaguesEnabled } from "./extra-leagues-flag";
import { europeanSeasonYear } from "./league-season";
import { fetchFixtureStarts, fetchPlayerLineups, lineupFetchCount, resolveLineups } from "./player-lineups";
import type { ClubCorrection } from "./club-assignment";

export const ORIGINAL_CLUB_AUDIT_KEY = "club_lineup_audit_original_v1";
const CLUB_REPAIRS_KEY = "club_lineup_audit_repairs_v1";
const LINEUP_REPORT_KEY = "club_lineup_repair_report_v1";

type Row = Record<string, unknown>;

async function readMeta<T>(key: string): Promise<T | null> {
  const rows = await sql<{ value: string }>("select value from game_meta where key=$1", [key]);
  if (!rows[0]) return null;
  return JSON.parse(rows[0].value) as T;
}

async function writeMeta(key: string, value: unknown, overwrite = true): Promise<void> {
  await sql(
    "insert into game_meta (key,value) values ($1,$2) on conflict (key) do " +
      (overwrite ? "update set value=excluded.value, updated_at=now()" : "nothing"),
    [key, JSON.stringify(value)],
  );
}

const LATEST_CTE =
  "with latest as (" +
  " select distinct on (s.api_player_id) s.api_player_id, s.api_team_id, s.api_fixture_id, s.match_date, s.league_id" +
  " from player_match_stats s join fixtures f on f.api_fixture_id=s.api_fixture_id" +
  " where s.match_date >= $1::date and f.status in ('FT','AET','PEN')" +
  " order by s.api_player_id, s.match_date desc, s.api_fixture_id desc, s.api_team_id desc" +
  ") ";

async function playerEvidence(where: string, params: unknown[], season: number): Promise<Row[]> {
  return sql<Row>(
    LATEST_CTE +
    "select p.id, p.name, p.active, p.price_valued as \"priceValued\", p.club, p.league, p.league_id as \"leagueId\"," +
    " p.api_team_id as \"teamId\", p.season_appearances as appearances, p.season_lineups as lineups," +
    " p.season_minutes as minutes, p.current_price::float8 as price, p.target_price::float8 as target," +
    " p.model_value::float8 as \"modelValue\", p.stats_updated_at as \"statsUpdatedAt\"," +
    " l.api_team_id as \"latestTeamId\", t.name as \"latestClub\", t.league_id as \"latestLeagueId\"," +
    " t.league_name as \"latestLeague\", to_char(l.match_date,'YYYY-MM-DD') as \"latestDate\"," +
    " l.api_fixture_id as \"latestFixtureId\"," +
    " (p.api_team_id is not distinct from l.api_team_id and p.league_id is not distinct from t.league_id) as correct" +
    " from players p left join latest l on l.api_player_id=p.api_player_id" +
    " left join teams t on t.api_team_id=l.api_team_id" +
    " where p.merged_into is null and (" + where + ") order by p.id",
    [season + "-07-01", ...params],
  );
}

type OriginalAudit = {
  capturedAt: string;
  original: Row[];
  hidden: Row[];
  mismatches: Row[];
};

/** Save evidence before repairing, while the original correction timestamps still exist. */
export async function captureOriginalClubAudit(now = new Date()): Promise<void> {
  if (await readMeta<OriginalAudit>(ORIGINAL_CLUB_AUDIT_KEY)) return;
  const season = europeanSeasonYear(now);
  const visible = visibleLeagues(extraLeaguesEnabled()).map((l) => l.id);
  // The first correction run logged 76 changes at 2026-12-31 23:01:56 UTC.
  const original = await playerEvidence(
    "p.stats_updated_at >= $2::timestamptz and p.stats_updated_at <= $3::timestamptz",
    ["2026-12-31T23:01:55.000Z", "2026-12-31T23:01:56.500Z"],
    season,
  );
  const hidden = await playerEvidence(
    "(p.active=false or p.league_id is null or not (p.league_id = any($2::int[])))" +
      " and (p.price_valued=true or exists (select 1 from price_history h where h.player_id=p.id and h.price_date >= '2027-01-01'::date))",
    [visible],
    season,
  );
  const mismatches = await playerEvidence(
    "l.api_team_id is not null and t.api_team_id is not null" +
      " and (p.api_team_id is distinct from l.api_team_id or p.league_id is distinct from t.league_id)",
    [],
    season,
  );
  await writeMeta(ORIGINAL_CLUB_AUDIT_KEY, {
    capturedAt: now.toISOString(),
    original,
    hidden,
    mismatches,
  }, false);
}

export async function recordClubCorrections(corrections: ClubCorrection[]): Promise<void> {
  if (corrections.length === 0) return;
  const previous = (await readMeta<Array<ClubCorrection & { at: string }>>(CLUB_REPAIRS_KEY)) ?? [];
  const at = new Date().toISOString();
  await writeMeta(CLUB_REPAIRS_KEY, [...previous, ...corrections.map((c) => ({ ...c, at }))].slice(-1000));
}

type Candidate = {
  id: string;
  api_player_id: number;
  api_team_id: number;
  league_id: number;
  season_appearances: number;
  season_lineups: number | null;
  season_minutes: number;
};

async function priorityIds(): Promise<string[]> {
  const audit = await readMeta<OriginalAudit>(ORIGINAL_CLUB_AUDIT_KEY);
  const corrections = (await readMeta<ClubCorrection[]>(CLUB_REPAIRS_KEY)) ?? [];
  return [...new Set([
    ...(audit?.original.map((r) => String(r.id)) ?? []),
    ...corrections.map((r) => r.id),
  ])];
}

type RepairCounts = { checked: number; updated: number; restored: number; unknown: number; failed: number };

async function repairOne(c: Candidate, season: number, priority: boolean, counts: RepairCounts): Promise<void> {
  const input = {
    playerId: c.id,
    teamId: Number(c.api_team_id),
    leagueId: Number(c.league_id),
    season,
    appearances: asNumber(c.season_appearances),
    minutes: asNumber(c.season_minutes),
  };
  counts.checked += 1;
  let lineups = await resolveLineups(input);
  let fetched = false;
  if (lineups == null && process.env.API_FOOTBALL_KEY?.trim()) {
    fetched = await fetchPlayerLineups(Number(c.api_player_id), season);
    lineups = await resolveLineups(input);
    if (lineups == null && priority) {
      await fetchFixtureStarts(c.id, input.teamId, input.leagueId, season, 20);
      lineups = await resolveLineups(input);
    }
  }
  // A zero outside the previously corrected cohort may be a genuine substitute
  // count. Keep it only if the provider confirms it; do not erase it on a failed fetch.
  if (lineups == null && !priority && c.season_lineups != null && !fetched) {
    counts.failed += 1;
    return;
  }
  const before = c.season_lineups == null ? null : Number(c.season_lineups);
  if (lineups !== before) {
    const changed = await sql(
      "update players set season_lineups=$2 where id=$1 and api_team_id=$3 and league_id=$4" +
        " and season_lineups is not distinct from $5::integer returning id",
      [c.id, lineups, input.teamId, input.leagueId, before],
    );
    if (changed.length > 0) {
      counts.updated += 1;
      if (lineups != null) counts.restored += 1;
    }
  }
  if (lineups == null) counts.unknown += 1;
  if (!priority && c.season_lineups != null && (fetched || lineups != null)) {
    await sql(
      "insert into player_lineup_checks (player_id,season,team_id,league_id) values ($1,$2,$3,$4)" +
        " on conflict (player_id) do update set season=excluded.season, team_id=excluded.team_id," +
        " league_id=excluded.league_id, checked_at=now()",
      [c.id, season, input.teamId, input.leagueId],
    );
  }
}

async function saveReport(scope: string, counts: RepairCounts, requests: number): Promise<void> {
  const previous = (await readMeta<Record<string, unknown>>(LINEUP_REPORT_KEY)) ?? {};
  await writeMeta(LINEUP_REPORT_KEY, {
    ...previous,
    [scope]: { ...counts, requests, at: new Date().toISOString() },
  });
}

const CANDIDATE_COLUMNS =
  "p.id, p.api_player_id, p.api_team_id, p.league_id, p.season_appearances, p.season_lineups, p.season_minutes";

/** Repair lineups for the original club corrections and any newly unknown counts. */
export async function repairPriorityLineups(now = new Date()): Promise<RepairCounts> {
  const season = europeanSeasonYear(now);
  const ids = await priorityIds();
  const counts: RepairCounts = { checked: 0, updated: 0, restored: 0, unknown: 0, failed: 0 };
  const start = lineupFetchCount();
  const rows = await sql<Candidate>(
    "select " + CANDIDATE_COLUMNS +
      " from players p where p.merged_into is null and p.api_player_id is not null" +
      " and p.api_team_id is not null and p.league_id is not null" +
      " and ((p.id = any($1::text[]) and p.season_lineups=0 and (p.season_appearances>0 or p.season_minutes>0))" +
      " or (p.season_lineups is null and (p.season_appearances>0 or p.season_minutes>0)))" +
      " and not exists (select 1 from player_lineup_checks c where c.player_id=p.id and c.season=$2" +
      " and c.team_id=p.api_team_id and c.league_id=p.league_id and c.checked_at > now() - interval '12 hours')" +
      " order by case when p.id = any($1::text[]) then 0 else 1 end, p.active desc, p.id limit 160",
    [ids, season],
  );
  const { yieldIfHeapHigh } = await import("./memory");
  for (const c of rows) {
    if (await yieldIfHeapHigh("lineup-repair")) break;
    await repairOne(c, season, true, counts);
    if (process.env.API_FOOTBALL_KEY?.trim()) {
      await sql(
        "insert into player_lineup_checks (player_id,season,team_id,league_id) values ($1,$2,$3,$4)" +
          " on conflict (player_id) do update set season=excluded.season, team_id=excluded.team_id," +
          " league_id=excluded.league_id, checked_at=now()",
        [c.id, season, Number(c.api_team_id), Number(c.league_id)],
      );
    }
  }
  if (counts.checked > 0) {
    await saveReport("priority", counts, lineupFetchCount() - start);
    console.log("[lineups] priority repair " + JSON.stringify(counts));
  }
  return counts;
}

let backgroundRunning: Promise<void> | null = null;

/** Verify other players that have appearances but a stored zero, in small locked batches. */
export function startRemainingLineupRepair(): Promise<void> {
  if (backgroundRunning) return backgroundRunning;
  if (!process.env.API_FOOTBALL_KEY?.trim() || process.env.NODE_ENV === "test") return Promise.resolve();
  const run = async () => {
    const { withBackgroundJob, runOutsideBackgroundJob } = await import("./job-lock");
    const counts: RepairCounts = { checked: 0, updated: 0, restored: 0, unknown: 0, failed: 0 };
    const start = lineupFetchCount();
    const seen: string[] = [];
    const season = europeanSeasonYear();
    for (let batch = 0; batch < 100; batch += 1) {
      let done = false;
      let failedBatch = 0;
      const job = await runOutsideBackgroundJob(() => withBackgroundJob("lineup-repair", async () => {
        const rows = await sql<Candidate>(
          "select " + CANDIDATE_COLUMNS +
            " from players p where p.merged_into is null and p.api_player_id is not null" +
            " and p.api_team_id is not null and p.league_id is not null" +
            " and p.season_lineups=0 and p.season_appearances>0" +
            " and not (p.id = any($1::text[]))" +
            " and not exists (select 1 from player_lineup_checks c where c.player_id=p.id and c.season=$2" +
            " and c.team_id=p.api_team_id and c.league_id=p.league_id)" +
            " order by p.active desc, p.id limit 20",
          [seen, season],
        );
        if (rows.length === 0) {
          done = true;
          return;
        }
        for (const c of rows) {
          seen.push(c.id);
          const beforeFailed = counts.failed;
          await repairOne(c, season, false, counts);
          if (counts.failed > beforeFailed) failedBatch += 1;
        }
      }));
      await saveReport("remaining", { ...counts }, lineupFetchCount() - start);
      if (!job.ran || done || failedBatch >= 10) break;
      await new Promise<void>((resolve) => setTimeout(resolve, 1000));
    }
    const { invalidateMarketCache } = await import("./market-cache");
    invalidateMarketCache();
    console.log("[lineups] remaining repair " + JSON.stringify(counts));
  };
  backgroundRunning = run()
    .catch((error) => {
      console.warn("[lineups] remaining repair failed:", error instanceof Error ? error.message : String(error));
    })
    .finally(() => {
      backgroundRunning = null;
    });
  return backgroundRunning;
}

export async function readClubLineupAudit(now = new Date()): Promise<Record<string, unknown>> {
  const season = europeanSeasonYear(now);
  const original = await readMeta<OriginalAudit>(ORIGINAL_CLUB_AUDIT_KEY);
  const corrections = (await readMeta<ClubCorrection[]>(CLUB_REPAIRS_KEY)) ?? [];
  const ids = [...new Set([
    ...(original?.original.map((r) => String(r.id)) ?? []),
    ...corrections.map((r) => r.id),
    ...(original?.mismatches.map((r) => String(r.id)) ?? []),
  ])];
  const current = await playerEvidence("p.id = any($2::text[])", [ids], season);
  const visible = visibleLeagues(extraLeaguesEnabled()).map((l) => l.id);
  const gaps = await sql<Row>(
    "select p.id, p.name, p.club, p.league, p.active, p.current_price::float8 as price," +
      " p.target_price::float8 as target," +
      " round(((p.target_price / greatest(p.current_price,0.5) - 1) * 100)::numeric,2)::float8 as \"gapPct\"" +
      " from players p where p.merged_into is null and p.price_valued=true and p.target_price is not null" +
      " and p.current_price>0 and abs(p.target_price / greatest(p.current_price,0.5) - 1) > 0.20" +
      " order by p.active desc, abs(p.target_price / greatest(p.current_price,0.5) - 1) desc",
  );
  // Symmetric definition: current price differs from the corrected target by more than 20%.
  const priceFromTarget = await sql<Row>(
    "select p.id, p.name, p.club, p.league, p.active, p.current_price::float8 as price," +
      " p.target_price::float8 as target," +
      " round(((p.current_price / greatest(p.target_price,0.5) - 1) * 100)::numeric,2)::float8 as \"gapPct\"" +
      " from players p where p.merged_into is null and p.price_valued=true and p.target_price is not null" +
      " and p.current_price>0 and abs(p.current_price / greatest(p.target_price,0.5) - 1) > 0.20" +
      " order by p.active desc, abs(p.current_price / greatest(p.target_price,0.5) - 1) desc",
  );
  const counts = await sql<Row>(
    "select count(*) filter (where season_lineups is null)::int as unknown," +
      " count(*) filter (where season_lineups=0 and season_appearances>0)::int as \"zeroWithAppearances\"," +
      " count(*) filter (where season_lineups>0)::int as positive" +
      " from players where merged_into is null",
  );
  const realignments = await sql<Row>(
    "select key, value from game_meta where key in ('price_realign_far_gap_v1','price_realign_corrected_targets_v1','price_realign_damped_targets_v1','club_assignment_from_latest_fixture_v1')",
  );
  return {
    generatedAt: now.toISOString(),
    visibleLeagues: visible,
    syncedLeagues: SYNC_LEAGUES.map((l) => l.id),
    original,
    corrections,
    current,
    lineupRepair: await readMeta(LINEUP_REPORT_KEY),
    lineupCounts: counts[0] ?? null,
    gaps,
    priceFromTarget,
    realignments: Object.fromEntries(realignments.map((r) => {
      const v = JSON.parse(String(r.value)) as Record<string, unknown>;
      return [String(r.key), {
        key: v.key ?? null,
        ranAt: v.ranAt ?? v.at ?? null,
        realigned: v.realigned ?? null,
        corrected: v.corrected ?? null,
      }];
    })),
  };
}

import { asNumber, sql } from "./db";
import { countedApiFootballFetch } from "./api-football-client";
import { canSpendApiFootball, remainingApiFootballBudget } from "./api-football-usage";
import { SYNC_LEAGUES } from "./club-meta";
import { europeanSeasonYear } from "./league-season";
import { parseTransferFeeMillions } from "./career-value";
import { transferDestinationRejected } from "./transfer-guard";
import { startedFromSubstitute } from "./player-lineups";

/**
 * One-time data repairs, each recorded in game_meta and resumable across boots.
 *
 * Transfers: /transfers?player was read once per player and never again, so any
 * transfer the source added or corrected after that first read never reached
 * player_transfers. This re-reads every linked player's transfers once.
 *
 * Match logs: /fixtures/players was read once per finished fixture. If the source
 * listed more squad players later, those rows were never stored, leaving holes in
 * player match logs. This re-reads current-season finished league fixtures once and
 * inserts only missing rows. It never invents rows the source does not return.
 */

export const TRANSFER_REFRESH_KEY = "transfer_refresh_v1";
export const MATCH_LOG_REPAIR_KEY = "match_log_repair_v1";
const API_RESERVE = 3000;

type Envelope<T> = { response?: T; errors?: unknown; paging?: { current?: number; total?: number } };

async function getJson<T>(path: string): Promise<Envelope<T> | null> {
  if (!process.env.API_FOOTBALL_KEY?.trim()) return null;
  if ((await remainingApiFootballBudget()) <= API_RESERVE) return null;
  if (!(await canSpendApiFootball(1))) return null;
  const response = await countedApiFootballFetch(path, 20_000);
  if (!response || !response.ok) return null;
  const data = (await response.json()) as Envelope<T>;
  const errors = data.errors;
  if (Array.isArray(errors) ? errors.length > 0 : errors && typeof errors === "object" && Object.keys(errors).length > 0) {
    return null;
  }
  return data;
}

async function readMeta<T>(key: string): Promise<T | null> {
  const rows = await sql<{ value: string }>("select value from game_meta where key = $1", [key]);
  if (!rows[0]) return null;
  try {
    return JSON.parse(rows[0].value) as T;
  } catch {
    return null;
  }
}

async function writeMeta(key: string, value: unknown): Promise<void> {
  await sql(
    "insert into game_meta (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value, updated_at = now()",
    [key, JSON.stringify(value)],
  );
}

type TransferItem = {
  player?: { id?: number };
  transfers?: Array<{
    date?: string;
    type?: string;
    teams?: { in?: { id?: number; name?: string }; out?: { id?: number; name?: string } };
  }>;
};

export type TransferRefreshState = {
  status: "running" | "done";
  cursor: number;
  checked: number;
  playersGained: number;
  transfersAdded: number;
  failed: number;
  startedAt: string;
  finishedAt?: string;
  requests: number;
};

export async function refreshTransfersOnce(maxRequests = 7000): Promise<TransferRefreshState | null> {
  let state = await readMeta<TransferRefreshState>(TRANSFER_REFRESH_KEY);
  if (state?.status === "done") return state;
  if (!process.env.API_FOOTBALL_KEY?.trim()) return state;
  state ??= {
    status: "running",
    cursor: 0,
    checked: 0,
    playersGained: 0,
    transfersAdded: 0,
    failed: 0,
    startedAt: new Date().toISOString(),
    requests: 0,
  };
  let spent = 0;
  while (spent < maxRequests) {
    const players = await sql<{ api_player_id: number }>(
      "select distinct api_player_id from players where merged_into is null and api_player_id is not null and api_player_id > $1 order by api_player_id limit 50",
      [state.cursor],
    );
    if (players.length === 0) {
      state.status = "done";
      state.finishedAt = new Date().toISOString();
      await writeMeta(TRANSFER_REFRESH_KEY, state);
      console.log("[repair] " + TRANSFER_REFRESH_KEY + " done " + JSON.stringify(state));
      return state;
    }
    for (const p of players) {
      if (spent >= maxRequests) break;
      const data = await getJson<TransferItem[]>("/transfers?player=" + p.api_player_id);
      spent += 1;
      state.requests += 1;
      if (data && (data.paging?.total ?? 1) > 1) {
        let pageFailed = false;
        for (let page = 2; page <= (data.paging?.total ?? 1); page += 1) {
          const more = await getJson<TransferItem[]>("/transfers?player=" + p.api_player_id + "&page=" + page);
          spent += 1;
          state.requests += 1;
          if (!more) { pageFailed = true; break; }
          data.response = [...(data.response ?? []), ...(more.response ?? [])];
        }
        if (pageFailed) {
          state.failed += 1;
          await writeMeta(TRANSFER_REFRESH_KEY, state);
          return state;
        }
      }
      if (!data) {
        state.failed += 1;
        if ((await remainingApiFootballBudget()) <= API_RESERVE) {
          await writeMeta(TRANSFER_REFRESH_KEY, state);
          return state;
        }
        // Leave the cursor before this player so a later boot retries it.
        await writeMeta(TRANSFER_REFRESH_KEY, state);
        return state;
      }
      const item = data.response?.find((entry) => entry.player?.id === p.api_player_id) ?? data.response?.[0];
      const before = await sql<{ n: string | number }>(
        "select count(*) as n from player_transfers where api_player_id = $1",
        [p.api_player_id],
      );
      const beforeCount = asNumber(before[0]?.n ?? 0);
      for (const t of item?.transfers ?? []) {
        const date = t.date?.slice(0, 10);
        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        const feeText = t.type?.trim() || null;
        const toTeamId = t.teams?.in?.id ?? 0;
        const toTeam = t.teams?.in?.name ?? null;
        const playerName = await sql<{ name: string }>("select name from players where api_player_id = $1 limit 1", [p.api_player_id]);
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
          "insert into player_transfers (api_player_id, transfer_date, from_team_id, from_team, to_team_id, to_team, fee_text, fee_millions) " +
            "values ($1, $2::date, $3, $4, $5, $6, $7, $8) " +
            "on conflict (api_player_id, transfer_date, from_team_id, to_team_id) do update set " +
            "fee_text = coalesce(excluded.fee_text, player_transfers.fee_text), " +
            "fee_millions = coalesce(excluded.fee_millions, player_transfers.fee_millions), " +
            "from_team = coalesce(excluded.from_team, player_transfers.from_team), " +
            "to_team = coalesce(excluded.to_team, player_transfers.to_team), fetched_at = now()",
          [
            p.api_player_id,
            date,
            t.teams?.out?.id ?? 0,
            t.teams?.out?.name ?? null,
            t.teams?.in?.id ?? 0,
            t.teams?.in?.name ?? null,
            feeText,
            parseTransferFeeMillions(feeText),
          ],
        );
      }
      const after = await sql<{ n: string | number }>(
        "select count(*) as n from player_transfers where api_player_id = $1",
        [p.api_player_id],
      );
      const added = asNumber(after[0]?.n ?? 0) - beforeCount;
      if (added > 0) {
        state.playersGained += 1;
        state.transfersAdded += added;
      }
      state.checked += 1;
      state.cursor = p.api_player_id;
    }
    await writeMeta(TRANSFER_REFRESH_KEY, state);
  }
  return state;
}

type FixturePlayersTeam = {
  team?: { id?: number };
  players?: Array<{
    player?: { id?: number };
    statistics?: Array<{
      games?: { minutes?: number | null; rating?: string | null; substitute?: boolean | null };
      goals?: { total?: number | null; assists?: number | null };
      cards?: { yellow?: number | null; red?: number | null };
    }>;
  }>;
};

export type MatchLogRepairState = {
  status: "running" | "done";
  season: number;
  fixturesChecked: number;
  fixturesFailed: number;
  rowsAdded: number;
  playersGained: number;
  doneFixtureIds: number[];
  gainedPlayerIds: number[];
  startedAt: string;
  finishedAt?: string;
};

export async function repairMatchLogsOnce(maxRequests = 2500): Promise<MatchLogRepairState | null> {
  const season = europeanSeasonYear();
  let state = await readMeta<MatchLogRepairState>(MATCH_LOG_REPAIR_KEY);
  if (state?.status === "done") return state;
  if (!process.env.API_FOOTBALL_KEY?.trim()) return state;
  state ??= {
    status: "running",
    season,
    fixturesChecked: 0,
    fixturesFailed: 0,
    rowsAdded: 0,
    playersGained: 0,
    doneFixtureIds: [],
    gainedPlayerIds: [],
    startedAt: new Date().toISOString(),
  };
  const done = new Set(state.doneFixtureIds);
  const gained = new Set(state.gainedPlayerIds);
  const fixtures = await sql<{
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
    "select api_fixture_id, league_id, match_date, home_team_id, home_team_name, away_team_id, away_team_name, home_goals, away_goals " +
      "from fixtures where season = $1 and league_id = any($2::int[]) and status in ('FT','AET','PEN') and players_fetched = true " +
      "order by match_date, api_fixture_id",
    [season, SYNC_LEAGUES.map((l) => l.id)],
  );
  let spent = 0;
  for (const fx of fixtures) {
    if (done.has(fx.api_fixture_id)) continue;
    if (spent >= maxRequests) break;
    const data = await getJson<FixturePlayersTeam[]>("/fixtures/players?fixture=" + fx.api_fixture_id);
    spent += 1;
    if (!data) {
      state.fixturesFailed += 1;
      if ((await remainingApiFootballBudget()) <= API_RESERVE) break;
      continue;
    }
    if (!Array.isArray(data.response) || data.response.length === 0) {
      // The source has no player data for this fixture; nothing to add.
      state.fixturesFailed += 1;
      done.add(fx.api_fixture_id);
      continue;
    }
    const matchDate = fx.match_date instanceof Date ? fx.match_date.toISOString().slice(0, 10) : String(fx.match_date).slice(0, 10);
    const score = fx.home_goals != null && fx.away_goals != null ? " (" + fx.home_goals + "-" + fx.away_goals + ")" : "";
    const fixtureLabel = fx.home_team_name + " vs " + fx.away_team_name + score;
    for (const teamBlock of data.response) {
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
        const ratingNum = ratingRaw != null && ratingRaw !== "" && ratingRaw !== "–" ? Number(ratingRaw) : null;
        const rating = played && ratingNum != null && Number.isFinite(ratingNum) && ratingNum > 0 ? Math.round(ratingNum * 100) / 100 : null;
        const inserted = await sql<{ api_player_id: number }>(
          "insert into player_match_stats (api_fixture_id, api_player_id, api_team_id, match_date, league_id, opponent_name, fixture_label, minutes, rating, goals, assists, yellow_cards, red_cards, played, source, started) " +
            "values ($1,$2,$3,$4::date,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'licensed-feed',$15) " +
            "on conflict (api_fixture_id, api_player_id) do nothing returning api_player_id",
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
        if (inserted.length > 0) {
          state.rowsAdded += 1;
          gained.add(apiPid);
        }
      }
    }
    done.add(fx.api_fixture_id);
    state.fixturesChecked += 1;
    if (state.fixturesChecked % 25 === 0) {
      state.doneFixtureIds = [...done];
      state.gainedPlayerIds = [...gained];
      state.playersGained = gained.size;
      await writeMeta(MATCH_LOG_REPAIR_KEY, state);
    }
  }
  const remaining = fixtures.filter((fx) => !done.has(fx.api_fixture_id)).length;
  if (remaining === 0) {
    state.status = "done";
    state.finishedAt = new Date().toISOString();
  }
  state.doneFixtureIds = [...done];
  state.gainedPlayerIds = [...gained];
  state.playersGained = gained.size;
  await writeMeta(MATCH_LOG_REPAIR_KEY, state);
  if (state.rowsAdded > 0) {
    await sql(
      "update player_match_stats s set player_id = p.id from players p where s.player_id is null and p.api_player_id = s.api_player_id",
    );
  }
  console.log(
    "[repair] " + MATCH_LOG_REPAIR_KEY + " " + state.status + " fixtures=" + state.fixturesChecked +
      " remaining=" + remaining + " rowsAdded=" + state.rowsAdded + " playersGained=" + state.playersGained,
  );
  return state;
}

export async function readDataRepairState(): Promise<{ transfers: TransferRefreshState | null; matchLogs: MatchLogRepairState | null }> {
  const transfers = await readMeta<TransferRefreshState>(TRANSFER_REFRESH_KEY);
  const matchLogs = await readMeta<MatchLogRepairState>(MATCH_LOG_REPAIR_KEY);
  if (matchLogs) {
    // Keep the audit small.
    return {
      transfers,
      matchLogs: { ...matchLogs, doneFixtureIds: [], gainedPlayerIds: matchLogs.gainedPlayerIds.slice(0, 0) },
    };
  }
  return { transfers, matchLogs };
}

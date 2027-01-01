import { countedApiFootballFetch } from "./api-football-client";
import {
  canSpendApiFootball,
  remainingApiFootballBudget,
} from "./api-football-usage";
import {
  EXTRA_LEAGUES,
  EXTRA_LEAGUE_STRENGTH_PRIOR,
  type TopLeague,
} from "./club-meta";
import { asNumber, sql } from "./db";
import { apiFootballKey } from "./football";
import { parseTransferFeeMillions } from "./career-value";
import { transferDestinationRejected } from "./transfer-guard";
import { heuristicSeasonYear } from "./league-season";
import { sleep } from "./pool";
import {
  buildSeasonBaseline,
  computeExchangeXIValue,
  setCalibratedLeagueStrengths,
  type PositionGroup,
  type SeasonStatSlice,
} from "./valuation";

const API_RESERVE = 250;
const PRIOR_STRENGTH = EXTRA_LEAGUE_STRENGTH_PRIOR;
const SHRINK_K = 30;
const MIN_FEE = 0.2;
const MIN_COMPLETE_N = 40;
const CV_FOLDS = 5;

type ApiEnvelope<T> = { response?: T };

type TeamTransferResponse = Array<{
  player?: { id?: number };
  transfers?: Array<{
    date?: string;
    type?: string;
    teams?: { in?: { id?: number; name?: string }; out?: { id?: number; name?: string } };
  }>;
}>;

export type FeeSample = {
  apiPlayerId: number;
  leagueId: number;
  fee: number;
  transferDate: string;
  age: number | null;
  positionGroup: PositionGroup;
  standingRank: number | null;
  leagueTeamCount: number | null;
  teamPlayed: number | null;
  teamPoints: number | null;
  slices: Array<SeasonStatSlice | null>;
};

export type LeagueFit = {
  leagueId: number;
  league: string;
  n: number;
  fittedStrength: number | null;
  shrunkStrength: number;
  ciLow: number | null;
  ciHigh: number | null;
  priorStrength: number;
  cvR2Log: number | null;
  cvRmseLog: number | null;
  cvMdapePct: number | null;
  priorCvR2Log: number | null;
  priorCvMdapePct: number | null;
  fitStatus: "complete" | "insufficient";
};

export type CalibrationReport = {
  status: "waiting-for-sync" | "waiting-for-transfers" | "complete" | "error";
  generatedAt: string;
  extraLeaguesEnabled: boolean;
  playerCounts: Array<{ leagueId: number; league: string; players: number; teams: number }>;
  transferTeamsFetched: number;
  transferTeamsTotal: number;
  feeSamples: number;
  leagues: LeagueFit[];
  samplePrices: Array<{
    label: string;
    premierLeague: number;
    byLeague: Array<{ leagueId: number; league: string; value: number; strength: number }>;
  }>;
  notes: string[];
};

async function calibrationGet<T>(path: string): Promise<ApiEnvelope<T> | null> {
  const key = apiFootballKey();
  if (!key) return null;
  if ((await remainingApiFootballBudget()) <= API_RESERVE) return null;
  if (!(await canSpendApiFootball(1))) return null;
  const response = await countedApiFootballFetch(path, 18_000);
  if (!response) return null;
  if (!response.ok) throw new Error(`API-Football ${path} HTTP ${response.status}`);
  return (await response.json()) as ApiEnvelope<T>;
}

export function leagueFitStatus(
  n: number,
  cvMdapePct: number | null,
  priorCvMdapePct: number | null,
): "complete" | "insufficient" {
  if (n < MIN_COMPLETE_N) return "insufficient";
  if (cvMdapePct == null || priorCvMdapePct == null) return "insufficient";
  return cvMdapePct < priorCvMdapePct ? "complete" : "insufficient";
}

export type CareerStatRow = {
  apiPlayerId: number;
  season: number;
  leagueId: number;
  teamId: number;
  minutes: number;
  rating: number | null;
  goals: number;
  assists: number;
  teamPlayed: number | null;
};

export function pickCareerRowForLeagueSeason(
  rows: CareerStatRow[],
  leagueId: number,
  season: number,
): CareerStatRow | null {
  const matching = rows
    .filter((row) => row.leagueId === leagueId && row.season === season && row.minutes > 0)
    .sort((a, b) => b.minutes - a.minutes);
  return matching[0] ?? null;
}

export function sellingLeagueIdForTransfer(input: {
  fromTeamId: number;
  season: number;
  teamLeagueById: Map<number, number>;
  careerRows: CareerStatRow[];
}): number | null {
  if (input.fromTeamId > 0) {
    const fromTeamLeague = input.teamLeagueById.get(input.fromTeamId);
    if (fromTeamLeague) return fromTeamLeague;
    const byTeam = input.careerRows
      .filter((row) => row.teamId === input.fromTeamId && row.season === input.season && row.minutes > 0)
      .sort((a, b) => b.minutes - a.minutes);
    if (byTeam[0]) return byTeam[0].leagueId;
  }
  return null;
}

/** Last fully completed season before the transfer date. */
export function lastCompletedSeasonBefore(
  dateIso: string,
  calendar: TopLeague["calendar"],
): number {
  const year = Number(dateIso.slice(0, 4));
  const month = Number(dateIso.slice(5, 7));
  const day = Number(dateIso.slice(8, 10));
  if (calendar === "calendar") {
    if (month === 12 && day >= 20) return year;
    return year - 1;
  }
  if (month >= 8) return year - 1;
  if (month <= 5) return year - 2;
  return year - 1;
}

function log(value: number): number {
  return Math.log(Math.max(value, 0.05));
}

function rmse(actual: number[], predicted: number[]): number {
  if (actual.length === 0) return Number.POSITIVE_INFINITY;
  const sse = actual.reduce((sum, value, i) => sum + (value - predicted[i]!) ** 2, 0);
  return Math.sqrt(sse / actual.length);
}

function r2(actual: number[], predicted: number[]): number {
  if (actual.length < 2) return 0;
  const mean = actual.reduce((sum, value) => sum + value, 0) / actual.length;
  const ssTot = actual.reduce((sum, value) => sum + (value - mean) ** 2, 0);
  const ssRes = actual.reduce((sum, value, i) => sum + (value - predicted[i]!) ** 2, 0);
  if (ssTot <= 0) return 0;
  return 1 - ssRes / ssTot;
}

function mdape(fees: number[], predictedFees: number[]): number {
  if (fees.length === 0) return 0;
  const pct = fees
    .map((fee, i) => Math.abs(predictedFees[i]! - fee) / fee)
    .sort((a, b) => a - b);
  const mid = Math.floor(pct.length / 2);
  const median = pct.length % 2 === 0 ? (pct[mid - 1]! + pct[mid]!) / 2 : pct[mid]!;
  return Math.round(median * 1000) / 10;
}

export function predictFee(sample: FeeSample, strength: number): number {
  const baseline = buildSeasonBaseline(sample.slices);
  const current = sample.slices[0];
  return computeExchangeXIValue({
    age: sample.age,
    positionGroup: sample.positionGroup,
    leagueId: sample.leagueId,
    standingRank: sample.standingRank,
    leagueTeamCount: sample.leagueTeamCount,
    teamPlayed: sample.teamPlayed,
    teamPoints: sample.teamPoints,
    seasonMinutes: current?.minutes ?? 0,
    seasonRating: current?.rating ?? null,
    seasonGoals: current?.goals ?? 0,
    seasonAssists: current?.assists ?? 0,
    recentAvgRating: null,
    recentGamesCount: 0,
    recentMinutes: 0,
    baseline,
    leagueStrengthOverride: strength,
  }).modelValue;
}

export function fitLeagueStrength(samples: FeeSample[]): number | null {
  if (samples.length === 0) return null;
  let best = PRIOR_STRENGTH;
  let bestRmse = Number.POSITIVE_INFINITY;
  for (let step = 45; step <= 110; step += 1) {
    const strength = step / 100;
    const actual = samples.map((sample) => log(sample.fee));
    const predicted = samples.map((sample) => log(predictFee(sample, strength)));
    const score = rmse(actual, predicted);
    if (score < bestRmse) {
      bestRmse = score;
      best = strength;
    }
  }
  return best;
}

export function shrinkStrength(fitted: number | null, n: number, prior = PRIOR_STRENGTH, k = SHRINK_K): number {
  if (fitted == null || n <= 0) return prior;
  return (n * fitted + k * prior) / (n + k);
}

function seededShuffle<T>(items: T[], seed: number): T[] {
  const out = [...items];
  let state = seed;
  for (let i = out.length - 1; i > 0; i -= 1) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const j = state % (i + 1);
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

function crossValidate(samples: FeeSample[], strengthForTrain: (train: FeeSample[]) => number): {
  r2: number | null;
  rmse: number | null;
  mdape: number | null;
} {
  if (samples.length < CV_FOLDS) return { r2: null, rmse: null, mdape: null };
  const shuffled = seededShuffle(samples, 42);
  const actual: number[] = [];
  const predictedLog: number[] = [];
  const fees: number[] = [];
  const predictedFees: number[] = [];
  for (let fold = 0; fold < CV_FOLDS; fold += 1) {
    const test = shuffled.filter((_, i) => i % CV_FOLDS === fold);
    const train = shuffled.filter((_, i) => i % CV_FOLDS !== fold);
    const strength = strengthForTrain(train);
    for (const sample of test) {
      const pred = predictFee(sample, strength);
      actual.push(log(sample.fee));
      predictedLog.push(log(pred));
      fees.push(sample.fee);
      predictedFees.push(pred);
    }
  }
  return {
    r2: Math.round(r2(actual, predictedLog) * 1000) / 1000,
    rmse: Math.round(rmse(actual, predictedLog) * 1000) / 1000,
    mdape: mdape(fees, predictedFees),
  };
}

function bootstrapCi(samples: FeeSample[]): { low: number | null; high: number | null } {
  if (samples.length < 8) return { low: null, high: null };
  const estimates: number[] = [];
  for (let b = 0; b < 200; b += 1) {
    const draw: FeeSample[] = [];
    let state = (42 + b * 997) >>> 0;
    for (let i = 0; i < samples.length; i += 1) {
      state = (state * 1664525 + 1013904223) >>> 0;
      draw.push(samples[state % samples.length]!);
    }
    estimates.push(shrinkStrength(fitLeagueStrength(draw), draw.length));
  }
  estimates.sort((a, b) => a - b);
  return {
    low: Math.round(estimates[Math.floor(estimates.length * 0.025)]! * 1000) / 1000,
    high: Math.round(estimates[Math.floor(estimates.length * 0.975)]! * 1000) / 1000,
  };
}

function profileValue(leagueId: number, strength: number, minutes: number, goals: number, rating: number): number {
  return computeExchangeXIValue({
    age: 25,
    positionGroup: "FW",
    leagueId,
    standingRank: 10,
    leagueTeamCount: 20,
    teamPlayed: 16,
    teamPoints: 20,
    seasonMinutes: minutes,
    seasonRating: rating,
    seasonGoals: goals,
    seasonAssists: 3,
    recentAvgRating: null,
    recentGamesCount: 0,
    recentMinutes: 0,
    leagueStrengthOverride: strength,
  }).modelValue;
}

export function samplePriceTable(
  strengths: Array<{ leagueId: number; league: string; strength: number }>,
): CalibrationReport["samplePrices"] {
  const profiles = [
    { label: "Lower-minutes forward", minutes: 600, goals: 3, rating: 6.8 },
    { label: "Regular squad forward", minutes: 800, goals: 4, rating: 6.8 },
    { label: "Higher-output forward still below the ceiling", minutes: 1000, goals: 5, rating: 6.8 },
  ];
  return profiles.map((profile) => {
    const premierLeague = profileValue(39, 1.15, profile.minutes, profile.goals, profile.rating);
    return {
      label: profile.label,
      premierLeague,
      byLeague: strengths.map((row) => ({
        leagueId: row.leagueId,
        league: row.league,
        strength: row.strength,
        value: profileValue(row.leagueId, row.strength, profile.minutes, profile.goals, profile.rating),
      })),
    };
  });
}

export async function loadCalibratedLeagueStrengths(): Promise<void> {
  const rows = await sql<{ league_id: number; shrunk_strength: string | number; fit_status: string | null }>(
    "select league_id, shrunk_strength, fit_status from league_strength_fit",
  ).catch(() => []);
  setCalibratedLeagueStrengths(
    rows
      .filter((row) => row.fit_status === "complete")
      .map((row) => ({ leagueId: row.league_id, strength: asNumber(row.shrunk_strength) })),
  );
}

function withoutRemovedLeagues(report: CalibrationReport): CalibrationReport {
  const extraIds = new Set(EXTRA_LEAGUES.map((league) => league.id));
  return {
    ...report,
    playerCounts: report.playerCounts.filter((row) => extraIds.has(row.leagueId)),
    leagues: report.leagues.filter((row) => extraIds.has(row.leagueId)),
    samplePrices: report.samplePrices.map((row) => ({
      ...row,
      byLeague: row.byLeague.filter((item) => extraIds.has(item.leagueId)),
    })),
  };
}

export async function readCalibrationReport(): Promise<CalibrationReport | null> {
  const rows = await sql<{ report: CalibrationReport | string }>(
    "select report from league_calibration_report where id = 1",
  ).catch(() => []);
  const raw = rows[0]?.report;
  if (!raw) return null;
  if (typeof raw === "string") {
    try {
      return withoutRemovedLeagues(JSON.parse(raw) as CalibrationReport);
    } catch {
      return null;
    }
  }
  return withoutRemovedLeagues(raw);
}

async function playerCounts(): Promise<CalibrationReport["playerCounts"]> {
  const rows = await sql<{ league_id: number; league: string; players: string | number; teams: string | number }>(
    `select p.league_id, p.league, count(*) as players,
            (select count(*) from teams t where t.league_id = p.league_id and t.active = true) as teams
     from players p
     where p.api_player_id is not null and p.league_id is not null and p.active = true
     group by p.league_id, p.league
     order by p.league_id`,
  );
  return rows.map((row) => ({
    leagueId: row.league_id,
    league: row.league,
    players: asNumber(row.players),
    teams: asNumber(row.teams),
  }));
}

export async function syncExtraLeagueTransfers(): Promise<{ fetched: number; remaining: number }> {
  const teams = await sql<{ api_team_id: number; league_id: number }>(
    "select api_team_id, league_id from teams where league_id = any($1::int[]) and active = true",
    [EXTRA_LEAGUES.map((league) => league.id)],
  );
  let fetched = 0;
  for (const team of teams) {
    const existing = await sql<{ api_team_id: number }>(
      "select api_team_id from league_transfer_sync where api_team_id = $1",
      [team.api_team_id],
    );
    if (existing[0]) continue;
    if ((await remainingApiFootballBudget()) <= API_RESERVE) break;
    const data = await calibrationGet<TeamTransferResponse>(`/transfers?team=${team.api_team_id}`);
    if (!data) break;
    for (const item of data.response ?? []) {
      const apiPlayerId = item.player?.id;
      if (!apiPlayerId) continue;
      for (const transfer of item.transfers ?? []) {
        const date = transfer.date?.slice(0, 10);
        if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
        const feeText = transfer.type?.trim() || null;
        const toTeamId = transfer.teams?.in?.id ?? 0;
        const known = toTeamId
          ? await sql<{ api_team_id: number }>("select api_team_id from teams where api_team_id = $1", [toTeamId])
          : [];
        if (
          transferDestinationRejected({
            toTeamId,
            toTeam: transfer.teams?.in?.name ?? null,
            playerName: null,
            knownTeamIds: new Set(known.map((row) => row.api_team_id)),
          })
        ) {
          continue;
        }
        await sql(
          `insert into player_transfers (
             api_player_id, transfer_date, from_team_id, from_team, to_team_id, to_team, fee_text, fee_millions
           ) values ($1, $2::date, $3, null, $4, null, $5, $6)
           on conflict (api_player_id, transfer_date, from_team_id, to_team_id) do update set
             fee_text = excluded.fee_text,
             fee_millions = excluded.fee_millions,
             fetched_at = now()`,
          [
            apiPlayerId,
            date,
            transfer.teams?.out?.id ?? 0,
            transfer.teams?.in?.id ?? 0,
            feeText,
            parseTransferFeeMillions(feeText),
          ],
        );
      }
    }
    await sql(
      `insert into league_transfer_sync (api_team_id, league_id, fetched_at)
       values ($1, $2, now())
       on conflict (api_team_id) do update set fetched_at = now()`,
      [team.api_team_id, team.league_id],
    );
    fetched += 1;
    await sleep(80);
  }
  const done = await sql<{ n: string | number }>(
    "select count(*) as n from league_transfer_sync where league_id = any($1::int[])",
    [EXTRA_LEAGUES.map((league) => league.id)],
  );
  return { fetched, remaining: Math.max(0, teams.length - asNumber(done[0]?.n ?? 0)) };
}

async function buildSamples(): Promise<FeeSample[]> {
  const extraIds = new Set(EXTRA_LEAGUES.map((league) => league.id));
  const calendarByLeague = new Map(EXTRA_LEAGUES.map((league) => [league.id, league.calendar]));
  const transfers = await sql<{
    api_player_id: number;
    transfer_date: string | Date;
    from_team_id: number;
    fee_millions: string | number | null;
  }>(
    `select api_player_id, transfer_date, from_team_id, fee_millions
     from player_transfers
     where fee_millions is not null and fee_millions >= $1
       and transfer_date >= '2022-01-01' and transfer_date <= '2026-12-31'`,
    [MIN_FEE],
  );
  const players = await sql<{
    api_player_id: number;
    birth_date: string | Date | null;
    position_group: PositionGroup;
  }>(
    "select api_player_id, birth_date, position_group from players where api_player_id is not null",
  );
  const playerById = new Map(players.map((row) => [row.api_player_id, row]));
  const stats = await sql<{
    api_player_id: number;
    season: number;
    league_id: number;
    team_id: number;
    minutes: number;
    rating: string | number | null;
    goals: number;
    assists: number;
    team_played: number | null;
  }>(
    `select api_player_id, season, league_id, team_id, minutes, rating, goals, assists, team_played
     from player_career_season_stats`,
  );
  const statsByPlayer = new Map<number, CareerStatRow[]>();
  for (const row of stats) {
    const list = statsByPlayer.get(row.api_player_id) ?? [];
    list.push({
      apiPlayerId: row.api_player_id,
      season: row.season,
      leagueId: row.league_id,
      teamId: row.team_id,
      minutes: row.minutes,
      rating: row.rating == null ? null : asNumber(row.rating),
      goals: row.goals,
      assists: row.assists,
      teamPlayed: row.team_played,
    });
    statsByPlayer.set(row.api_player_id, list);
  }
  const teamRows = await sql<{ api_team_id: number; league_id: number }>(
    "select api_team_id, league_id from teams",
  );
  const teamLeagueById = new Map(teamRows.map((row) => [row.api_team_id, row.league_id]));
  const standings = await sql<{
    league_id: number;
    season: number;
    team_id: number;
    standing_rank: number | null;
    points: number | null;
    played: number | null;
    team_count: number | null;
  }>("select league_id, season, team_id, standing_rank, points, played, team_count from historical_standings");
  const standingByKey = new Map(
    standings.map((row) => [`${row.league_id}:${row.season}:${row.team_id}`, row]),
  );

  const samples: FeeSample[] = [];
  const seen = new Set<string>();
  for (const transfer of transfers) {
    const fee = asNumber(transfer.fee_millions);
    if (!(fee >= MIN_FEE)) continue;
    const date =
      transfer.transfer_date instanceof Date
        ? transfer.transfer_date.toISOString().slice(0, 10)
        : String(transfer.transfer_date).slice(0, 10);
    const player = playerById.get(transfer.api_player_id);
    const careerRows = statsByPlayer.get(transfer.api_player_id);
    if (!player || !careerRows) continue;

    let chosenLeague: number | null = null;
    let chosenSeason: number | null = null;
    let chosenRow: CareerStatRow | null = null;
    for (const league of EXTRA_LEAGUES) {
      const season = lastCompletedSeasonBefore(date, league.calendar);
      const sellingLeague = sellingLeagueIdForTransfer({
        fromTeamId: transfer.from_team_id,
        season,
        teamLeagueById,
        careerRows,
      });
      if (sellingLeague != null && sellingLeague !== league.id) continue;
      if (sellingLeague == null && !careerRows.some((row) => row.leagueId === league.id && row.season === season && row.minutes > 0)) {
        continue;
      }
      const row = pickCareerRowForLeagueSeason(careerRows, league.id, season);
      if (!row) continue;
      chosenLeague = league.id;
      chosenSeason = season;
      chosenRow = row;
      break;
    }
    if (chosenLeague == null || chosenSeason == null || !chosenRow || !extraIds.has(chosenLeague)) continue;
    const key = `${transfer.api_player_id}:${date}:${fee}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const sliceFor = (season: number): SeasonStatSlice | null => {
      const row = pickCareerRowForLeagueSeason(careerRows, chosenLeague!, season);
      if (!row) return null;
      return {
        season,
        minutes: row.minutes,
        rating: row.rating,
        goals: row.goals,
        assists: row.assists,
        teamPlayed: row.teamPlayed,
      };
    };
    const standing = standingByKey.get(`${chosenLeague}:${chosenSeason}:${chosenRow.teamId}`);
    const birth =
      player.birth_date instanceof Date
        ? player.birth_date.toISOString().slice(0, 10)
        : player.birth_date;
    let age: number | null = null;
    if (birth && /^\d{4}-\d{2}-\d{2}$/.test(birth)) {
      age = Number(date.slice(0, 4)) - Number(birth.slice(0, 4));
      if (date.slice(5) < birth.slice(5)) age -= 1;
    }
    samples.push({
      apiPlayerId: transfer.api_player_id,
      leagueId: chosenLeague,
      fee,
      transferDate: date,
      age,
      positionGroup: player.position_group,
      standingRank: standing?.standing_rank ?? null,
      leagueTeamCount: standing?.team_count ?? null,
      teamPlayed: standing?.played ?? chosenRow.teamPlayed ?? null,
      teamPoints: standing?.points ?? null,
      slices: [sliceFor(chosenSeason), sliceFor(chosenSeason - 1), sliceFor(chosenSeason - 2)],
    });
  }
  void calendarByLeague;
  return samples;
}

async function writeReport(report: CalibrationReport): Promise<void> {
  await sql(
    `insert into league_calibration_report (id, status, report, updated_at)
     values (1, $1, $2::jsonb, now())
     on conflict (id) do update set status = excluded.status, report = excluded.report, updated_at = now()`,
    [report.status, JSON.stringify(report)],
  );
}

export async function runLeagueCalibration(extraEnabled: boolean): Promise<CalibrationReport> {
  const counts = await playerCounts().catch(() => []);
  const extraCounts = EXTRA_LEAGUES.map((league) => {
    const row = counts.find((item) => item.leagueId === league.id);
    return {
      leagueId: league.id,
      league: league.name,
      players: row?.players ?? 0,
      teams: row?.teams ?? 0,
    };
  });
  const synced = extraCounts.every((row) => row.players >= 200 && row.teams >= 10);
  const notes = [
    "Strengths are fitted on API-Football fee-paying transfers using career-season rows from the selling domestic league in the last completed season before the transfer.",
    "A league is marked complete only with n>=40 and cross-validated median absolute percent error better than the 0.85 prior; otherwise the prior is kept.",
    "The v1.2 coefficients and the published top-5 strengths stay fixed.",
    `Small samples shrink toward the prior ${PRIOR_STRENGTH} with k=${SHRINK_K}.`,
  ];

  if (!synced) {
    const report: CalibrationReport = {
      status: "waiting-for-sync",
      generatedAt: new Date().toISOString(),
      extraLeaguesEnabled: extraEnabled,
      playerCounts: extraCounts,
      transferTeamsFetched: 0,
      transferTeamsTotal: extraCounts.reduce((sum, row) => sum + row.teams, 0),
      feeSamples: 0,
      leagues: [],
      samplePrices: [],
      notes,
    };
    await writeReport(report).catch(() => undefined);
    return report;
  }

  const transferProgress = await syncExtraLeagueTransfers();
  const teamTotal = extraCounts.reduce((sum, row) => sum + row.teams, 0);
  const fetchedTeams = teamTotal - transferProgress.remaining;
  if (transferProgress.remaining > 0) {
    const report: CalibrationReport = {
      status: "waiting-for-transfers",
      generatedAt: new Date().toISOString(),
      extraLeaguesEnabled: extraEnabled,
      playerCounts: extraCounts,
      transferTeamsFetched: fetchedTeams,
      transferTeamsTotal: teamTotal,
      feeSamples: 0,
      leagues: [],
      samplePrices: [],
      notes,
    };
    await writeReport(report).catch(() => undefined);
    return report;
  }

  const samples = await buildSamples();
  const leagues: LeagueFit[] = [];
  for (const league of EXTRA_LEAGUES) {
    const leagueSamples = samples.filter((sample) => sample.leagueId === league.id);
    const fitted = fitLeagueStrength(leagueSamples);
    const shrunk = shrinkStrength(fitted, leagueSamples.length);
    const ci = bootstrapCi(leagueSamples);
    const after = crossValidate(leagueSamples, (train) =>
      shrinkStrength(fitLeagueStrength(train), train.length),
    );
    const before = crossValidate(leagueSamples, () => PRIOR_STRENGTH);
    const fitStatus = leagueFitStatus(leagueSamples.length, after.mdape, before.mdape);
    const publishedStrength = fitStatus === "complete" ? shrunk : PRIOR_STRENGTH;
    leagues.push({
      leagueId: league.id,
      league: league.name,
      n: leagueSamples.length,
      fittedStrength: fitted,
      shrunkStrength: Math.round(publishedStrength * 1000) / 1000,
      ciLow: ci.low,
      ciHigh: ci.high,
      priorStrength: PRIOR_STRENGTH,
      cvR2Log: after.r2,
      cvRmseLog: after.rmse,
      cvMdapePct: after.mdape,
      priorCvR2Log: before.r2,
      priorCvMdapePct: before.mdape,
      fitStatus,
    });
    await sql(
      `insert into league_strength_fit (
         league_id, fitted_strength, shrunk_strength, ci_low, ci_high, sample_n, fit_status, updated_at
       ) values ($1, $2, $3, $4, $5, $6, $7, now())
       on conflict (league_id) do update set
         fitted_strength = excluded.fitted_strength,
         shrunk_strength = excluded.shrunk_strength,
         ci_low = excluded.ci_low,
         ci_high = excluded.ci_high,
         sample_n = excluded.sample_n,
         fit_status = excluded.fit_status,
         updated_at = now()`,
      [league.id, fitted ?? PRIOR_STRENGTH, publishedStrength, ci.low, ci.high, leagueSamples.length, fitStatus],
    );
  }
  await loadCalibratedLeagueStrengths();

  const report: CalibrationReport = {
    status: "complete",
    generatedAt: new Date().toISOString(),
    extraLeaguesEnabled: extraEnabled,
    playerCounts: extraCounts,
    transferTeamsFetched: fetchedTeams,
    transferTeamsTotal: teamTotal,
    feeSamples: samples.length,
    leagues,
    samplePrices: samplePriceTable(
      leagues.map((row) => ({
        leagueId: row.leagueId,
        league: row.league,
        strength: row.shrunkStrength,
      })),
    ),
    notes: [
      ...notes,
      `Current-season heuristic years: ${EXTRA_LEAGUES.map((league) => `${league.name} ${heuristicSeasonYear(league)}`).join(", ")}.`,
    ],
  };
  await writeReport(report);
  console.log(
    `[calibration] complete: fees=${samples.length}, ` +
      leagues.map((row) => `${row.league} n=${row.n} strength=${row.shrunkStrength} ${row.fitStatus}`).join("; "),
  );
  return report;
}

export async function runLeagueCalibrationAfterDailySync(
  extraEnabled: boolean,
): Promise<CalibrationReport | null> {
  const rows = await sql<{
    last_sync_completed_at: string | Date | null;
    last_calibration_at: string | Date | null;
  }>(
    "select last_sync_completed_at, last_calibration_at from universe_sync_state where singleton = true",
  ).catch(() => []);
  const syncAt = rows[0]?.last_sync_completed_at
    ? new Date(rows[0].last_sync_completed_at).getTime()
    : Number.NaN;
  const calibratedAt = rows[0]?.last_calibration_at
    ? new Date(rows[0].last_calibration_at).getTime()
    : Number.NaN;
  if (!Number.isFinite(syncAt)) {
    return readCalibrationReport();
  }
  if (Number.isFinite(calibratedAt) && calibratedAt >= syncAt) {
    return readCalibrationReport();
  }
  const report = await runLeagueCalibration(extraEnabled);
  if (report.status === "complete" || report.status === "waiting-for-transfers" || report.status === "waiting-for-sync") {
    await sql(
      "update universe_sync_state set last_calibration_at = now(), updated_at = now() where singleton = true",
    ).catch(() => undefined);
  }
  return report;
}

export function calibrationSummary(report: CalibrationReport | null): Record<string, unknown> {
  if (!report) return { status: "missing" };
  return {
    status: report.status,
    generatedAt: report.generatedAt,
    extraLeaguesEnabled: report.extraLeaguesEnabled,
    feeSamples: report.feeSamples,
    transferTeamsFetched: report.transferTeamsFetched,
    transferTeamsTotal: report.transferTeamsTotal,
    playerCounts: report.playerCounts,
    leagues: report.leagues.map((row) => ({
      leagueId: row.leagueId,
      league: row.league,
      n: row.n,
      shrunkStrength: row.shrunkStrength,
      ciLow: row.ciLow,
      ciHigh: row.ciHigh,
      cvR2Log: row.cvR2Log,
      cvMdapePct: row.cvMdapePct,
      priorCvMdapePct: row.priorCvMdapePct,
      fitStatus: row.fitStatus,
    })),
  };
}

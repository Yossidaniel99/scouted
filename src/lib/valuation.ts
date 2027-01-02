import {
  EXTRA_LEAGUE_BY_ID,
  EXTRA_LEAGUE_STRENGTH_PRIOR,
  SYNC_LEAGUE_BY_ID,
  TOP_5_LEAGUE_BY_ID,
} from "./club-meta";
import { ageForValuation, isValidPlayerAge } from "./player-age";

export type PositionGroup = "GK" | "DF" | "MF" | "FW";

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Calibrated v1.0 log-linear Exchange XI valuation model.
 * Fitted via Ridge regression on 702 matched 2022-2026 top-5 European league
 * fee-paying transfers from API-Football /transfers (24.7% coverage of 2,847
 * players with 2026 stats), with a monotonic positive rating prior (+0.25)
 * and Duan's smearing factor (1.60) for log-to-level expectation.
 *
 * Coin scale: 1 coin = €1M-equivalent (play money only; users trade against the house).
 * No demand factor. Contract length and national-team caps are unavailable in API-Football.
 */
export const MODEL_META = {
  version: "v1.2",
  calibrationDate: "2026-12-30",
  calibrationSample: 800,
  calibrationUniverse: 2847,
  coveragePct: 28.1,
  cvFolds: 5,
  cvR2Log: 0.495,
  cvRmseLog: 0.902,
  cvMdapePct: 52.6,
  publishedR2Log: 0.513,
  publishedRmseLog: 0.886,
  publishedMdapePct: 51.5,
  duanSmearing: 1.423,
  dailyMoveCapPct: 6.0,
  /** Fraction of the remaining gap to the model target closed each live day. */
  dailyGapFraction: 0.3,
  /** Snap to the target when the remaining relative gap is below this percentage. */
  dailySnapGapPct: 0.3,
  /** First Asia/Jerusalem day using smoothed live prices; earlier days keep the original rule. */
  dailySmoothingStartDate: "2027-01-01",
  rolloutDays: 10,
} as const;

/** After launch, a new model target is phased in linearly over this many days. */
export const MODEL_ROLLOUT_DAYS = MODEL_META.rolloutDays;

export const MODEL_COEF = {
  intercept: -0.75,
  ageDev: -0.8278,
  ageDev2: 0.1393,
  ageOver29: -0.714,
  pos_GK: 0.4259,
  pos_DF: -0.0588,
  pos_FW: 0.0361,
  leagueStrengthDev: 4.1024,
  clubStrength: 1.6578,
  logWeightedMin: 0.978,
  ratingDev: 0.25,
  posProd: 1.6292,
  progression: 0.15,
} as const;

/** Weights for the multi-season baseline: current season, previous, two seasons ago. */
export const SEASON_BASELINE_WEIGHTS = [0.5, 0.3, 0.2] as const;

const CEILING_BY_POS: Record<PositionGroup, number> = {
  GK: 95,
  DF: 130,
  MF: 185,
  FW: 210,
};

const FLOOR_BY_LEAGUE: Record<number, number> = Object.fromEntries(
  [...SYNC_LEAGUE_BY_ID.values()].map((league) => [league.id, league.floor]),
);

const calibratedStrength = new Map<number, number>();

export function setCalibratedLeagueStrengths(
  rows: Array<{ leagueId: number; strength: number }>,
): void {
  calibratedStrength.clear();
  for (const row of rows) {
    if (!EXTRA_LEAGUE_BY_ID.has(row.leagueId)) continue;
    if (!Number.isFinite(row.strength)) continue;
    calibratedStrength.set(row.leagueId, row.strength);
  }
}

export const CURRENT_PERFORMANCE = {
  baselineRating: 6.75,
  ratingRange: 0.5,
  productionRange: 0.7,
  minWeight: 0.25,
  maxWeight: 0.75,
} as const;

export type ModelValueInput = {
  age: number | null;
  positionGroup: PositionGroup;
  leagueId: number | null;
  standingRank: number | null;
  leagueTeamCount: number | null;
  teamPlayed: number | null;
  teamPoints: number | null;
  seasonMinutes: number;
  seasonRating: number | null;
  seasonGoals: number;
  seasonAssists: number;
  recentAvgRating: number | null;
  recentGamesCount: number;
  recentMinutes: number;
  /** Multi-season baseline. When present, replaces current-season minutes, rating and production in V. */
  baseline?: SeasonBaseline | null;
  /** Used by the fee calibration grid search. Live pricing leaves this unset. */
  leagueStrengthOverride?: number | null;
  /**
   * League strength before a club move. When set, the league-driven value
   * change is capped and phased in by leagueChangeWeight.
   */
  priorLeagueStrength?: number | null;
  /** 0 keeps the prior league strength; 1 applies the capped league change. */
  leagueChangeWeight?: number | null;
  /** Parent-club league while the player is on loan. */
  parentLeagueId?: number | null;
  /**
   * Model value on the day before the move. While set, the capped move is
   * measured from this frozen value so a season flip or a minutes reset
   * cannot pull the anchor down with it.
   */
  priorMoveValue?: number | null;
  /** Club and league inputs from immediately before a move. */
  priorMove?: {
    leagueId: number | null;
    standingRank: number | null;
    leagueTeamCount: number | null;
    teamPlayed: number | null;
    teamPoints: number | null;
    leagueStrength: number;
  } | null;
  /**
   * Live pricing only. For a known age above 28 with current-season minutes,
   * replace the post-peak blend with the older-player blend below.
   * Career values and league calibration leave this unset.
   */
  olderPlayerBlend?: boolean;
};

export const OLDER_PLAYER_BLEND = {
  minAge: 28,
  referenceAge: 28,
  maxWeight: 0.75,
  minutesShareFull: 0.6,
  maxAdjustmentLog: Math.log(3),
} as const;

/** Fitted age contribution to log V, including the post-29 decline. */
export function ageContribution(age: number): number {
  const dev = (age - 24) / 5;
  return (
    MODEL_COEF.ageDev * dev +
    MODEL_COEF.ageDev2 * dev * dev +
    MODEL_COEF.ageOver29 * (Math.max(0, age - 29) / 5)
  );
}

export type SeasonStatSlice = {
  season: number;
  minutes: number;
  rating: number | null;
  goals: number;
  assists: number;
  teamPlayed: number | null;
  /** When set, used instead of minutes / (teamPlayed * 90). */
  minutesShare?: number | null;
};

export type SeasonBaseline = {
  minutesShare: number;
  evidenceMinutes: number;
  rating: number | null;
  goalsPer90: number;
  assistsPer90: number;
  seasonsUsed: number[];
};

export type ModelValueBreakdown = {
  modelValue: number;
  logV: number;
  leagueStrength: number;
  clubStrength: number;
  minutesShare: number;
  shrunkRating: number;
  posProd: number;
  progression: number;
  teenDamped: boolean;
  clampedBySanity: boolean;
  currentPerformanceWeight?: number;
  ageAdjustmentLog?: number;
};

export type RecentFormInput = {
  gamesPlayed: number;
  avgRating: number | null;
  totalMinutes: number;
  goals: number;
  assists: number;
  yellowCards: number;
  redCards: number;
};

export type SourcedNewsInput = {
  headline: string;
  source: string;
  url: string;
  publishedAt: string;
  impactPct: number;
};

export type DailyValuationResult = {
  modelVersion: string;
  modelValue: number;
  modelComponents: ModelValueBreakdown;
  formFactor: number;
  formDetail: {
    gamesPlayed: number;
    avgRating: number | null;
    goalsPer90: number;
    assistsPer90: number;
    minutesShare: number;
    cards: number;
    deltaPct: number;
  };
  newsFactor: number;
  newsDetail: {
    matchedCount: number;
    deltaPct: number;
    items: Array<{
      headline: string;
      source: string;
      url: string;
      date: string;
      decayedPct: number;
    }>;
  };
  targetPrice: number;
  prevPrice: number;
  rawNextPrice: number;
  dailyPrice: number;
  changePct: number;
  capped: boolean;
  /** Present on live prices calculated with fractional daily movement. */
  dailyGapFraction?: number;
  reset?: PriceReset;
  /** Unused-season damping applied to V before form and news. */
  unusedDamping?: {
    undampedModelValue: number;
    floor: number;
    k: number;
    missed: number;
    injuryMissed: number;
    nonInjuryMissed: number;
  };
};

export type PriceReset = {
  date: string;
  previousPrice: number;
  resetPrice: number;
  note: string;
  supersededToday?: unknown;
};

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function round4(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** Maximum value change attributed to a league switch, as a fraction. */
export const LEAGUE_CHANGE_MAX_MOVE = 0.3;
/** Maximum combined club-and-league value change on one move, as a fraction. */
export const CLUB_MOVE_MAX_DROP = 0.4;
/** Club matches at the new club before the capped league change is fully applied. */
export const LEAGUE_CHANGE_FULL_MATCHES = 10;

export function leagueChangeWeightFor(matchesAtNewClub: number): number {
  if (!(matchesAtNewClub > 0)) return 0;
  return Math.min(1, matchesAtNewClub / LEAGUE_CHANGE_FULL_MATCHES);
}

export function blendedLoanLeagueStrength(destinationLeagueId: number | null, parentLeagueId: number | null): number {
  const destination = leagueStrengthFor(destinationLeagueId);
  if (parentLeagueId == null) return destination;
  return (destination + leagueStrengthFor(parentLeagueId)) / 2;
}

export function leagueStrengthFor(leagueId: number | null): number {
  if (leagueId == null) return EXTRA_LEAGUE_STRENGTH_PRIOR;
  const top = TOP_5_LEAGUE_BY_ID.get(leagueId);
  if (top) return top.strength;
  const calibrated = calibratedStrength.get(leagueId);
  if (calibrated != null) return calibrated;
  if (EXTRA_LEAGUE_BY_ID.has(leagueId)) return EXTRA_LEAGUE_STRENGTH_PRIOR;
  return EXTRA_LEAGUE_STRENGTH_PRIOR;
}


/**
 * Weighted multi-season performance baseline.
 * slices[0] is the current season, then the previous completed season, then the one before.
 * Missing seasons are dropped and the remaining weights are renormalized.
 * Minutes share uses each season's own team matches, so a partial current season stays comparable.
 */
/** League matches a team must have played before a 0-minute current season counts as unused. */
export const UNUSED_CURRENT_SEASON_MIN_TEAM_MATCHES = 6;
/** Current-season weight reaches 1 after this many club matches. */
export const CURRENT_SEASON_FULL_WEIGHT_MATCHES = 10;

/**
 * Early-season blend: current-season evidence is weighted by club matches / 10
 * until the team has played enough matches. Unknown match counts keep full weight
 * so a minutes-only slice is not silently discarded.
 */
export function currentSeasonBlendWeight(teamPlayed: number | null | undefined): number {
  if (teamPlayed == null || !Number.isFinite(teamPlayed)) return 1;
  if (teamPlayed <= 0) return 0;
  return Math.min(1, teamPlayed / CURRENT_SEASON_FULL_WEIGHT_MATCHES);
}

export function buildSeasonBaseline(slices: Array<SeasonStatSlice | null | undefined>): SeasonBaseline | null {
  const used: Array<{ slice: SeasonStatSlice; weight: number }> = [];
  const current = slices[0];
  // A recorded current season with 0 minutes is real evidence of not playing,
  // but only after the team has played enough matches. Early in the season
  // everyone can still be on 0, so those zeros stay dropped and older seasons
  // keep their renormalized weights. A missing current slice is not a recorded zero.
  const keepUnusedCurrent =
    !!current &&
    current.minutes <= 0 &&
    current.teamPlayed != null &&
    current.teamPlayed >= UNUSED_CURRENT_SEASON_MIN_TEAM_MATCHES;
  slices.forEach((slice, i) => {
    if (!slice) return;
    if (slice.minutes <= 0 && !(i === 0 && keepUnusedCurrent)) return;
    let weight = SEASON_BASELINE_WEIGHTS[i] ?? 0;
    if (i === 0) weight *= currentSeasonBlendWeight(slice.teamPlayed);
    if (weight <= 0) return;
    used.push({ slice, weight });
  });
  if (used.length === 0) return null;
  const weightSum = used.reduce((sum, row) => sum + row.weight, 0);
  let share = 0;
  let evidence = 0;
  let ratingNum = 0;
  let ratingDen = 0;
  let goals = 0;
  let assists = 0;
  let minutes = 0;
  for (const { slice, weight } of used) {
    const w = weight / weightSum;
    const played = slice.teamPlayed && slice.teamPlayed > 0 ? slice.teamPlayed : 34;
    const sliceShare = slice.minutesShare != null && Number.isFinite(slice.minutesShare)
      ? slice.minutesShare
      : slice.minutes / (played * 90);
    share += w * clamp(sliceShare, 0, 1);
    evidence += w * slice.minutes;
    minutes += slice.minutes;
    goals += slice.goals;
    assists += slice.assists;
    if (slice.rating != null) {
      ratingNum += slice.rating * slice.minutes;
      ratingDen += slice.minutes;
    }
  }
  return {
    minutesShare: share,
    evidenceMinutes: evidence,
    rating: ratingDen > 0 ? ratingNum / ratingDen : null,
    goalsPer90: minutes > 0 ? (goals * 90) / minutes : 0,
    assistsPer90: minutes > 0 ? (assists * 90) / minutes : 0,
    seasonsUsed: used.map((row) => row.slice.season),
  };
}

/**
 * Computes the calibrated log-linear Exchange XI Value (V) in coins (1 coin ≈ €1M).
 */
export function computeExchangeXIValue(input: ModelValueInput): ModelValueBreakdown {
  if (input.priorMove) {
    const weight = clamp(input.leagueChangeWeight ?? 1, 0, 1);
    const prior = computeExchangeXIValue({
      ...input,
      priorMove: null,
      priorLeagueStrength: null,
      parentLeagueId: null,
      leagueId: input.priorMove.leagueId,
      standingRank: input.priorMove.standingRank,
      leagueTeamCount: input.priorMove.leagueTeamCount,
      teamPlayed: input.priorMove.teamPlayed,
      teamPoints: input.priorMove.teamPoints,
      leagueStrengthOverride: input.priorMove.leagueStrength,
    });
    const current = computeExchangeXIValue({
      ...input,
      priorMove: null,
      priorLeagueStrength: null,
    });
    const anchor = input.priorMoveValue != null && input.priorMoveValue > 0
      ? input.priorMoveValue
      : prior.modelValue;
    if (!(anchor > 0)) return current;
    const rawRatio = current.modelValue / anchor;
    const cappedRatio = clamp(rawRatio, 1 - CLUB_MOVE_MAX_DROP, 1 / (1 - CLUB_MOVE_MAX_DROP));
    const applied = 1 + (cappedRatio - 1) * weight;
    let modelValue = round2(anchor * applied);
    // A player who is still a regular after the move should not lose more than
    // the move cap because the season baseline was rebuilt. A low minutes share
    // is left uncapped so a real loss of playing time can still reprice him.
    if (
      input.priorMoveValue != null &&
      input.priorMoveValue > 0 &&
      current.minutesShare >= 0.55 &&
      modelValue < input.priorMoveValue * (1 - CLUB_MOVE_MAX_DROP)
    ) {
      modelValue = round2(input.priorMoveValue * (1 - CLUB_MOVE_MAX_DROP));
    }
    return { ...current, modelValue };
  }
  if (input.priorLeagueStrength != null && Number.isFinite(input.priorLeagueStrength)) {
    const weight = clamp(input.leagueChangeWeight ?? 1, 0, 1);
    const prior = computeExchangeXIValue({
      ...input,
      priorLeagueStrength: null,
      leagueStrengthOverride: input.priorLeagueStrength,
    });
    const current = computeExchangeXIValue({
      ...input,
      priorLeagueStrength: null,
    });
    if (!(prior.modelValue > 0)) return current;
    const rawRatio = current.modelValue / prior.modelValue;
    const cappedRatio = clamp(rawRatio, 1 - LEAGUE_CHANGE_MAX_MOVE, 1 / (1 - LEAGUE_CHANGE_MAX_MOVE));
    const applied = 1 + (cappedRatio - 1) * weight;
    return { ...current, modelValue: round2(prior.modelValue * applied) };
  }
  const knownAge = isValidPlayerAge(input.age) ? input.age : null;
  const age = ageForValuation(knownAge);
  const ageDev = (age - 24) / 5;
  const ageDev2 = ageDev * ageDev;
  const ageOver29 = Math.max(0, age - 29) / 5;

  const lgStrength =
    input.leagueStrengthOverride != null && Number.isFinite(input.leagueStrengthOverride)
      ? input.leagueStrengthOverride
      : input.parentLeagueId != null
        ? blendedLoanLeagueStrength(input.leagueId, input.parentLeagueId)
        : leagueStrengthFor(input.leagueId);
  const teamCount = Math.max(2, input.leagueTeamCount ?? 20);
  const rank = clamp(input.standingRank ?? Math.ceil(teamCount / 2), 1, teamCount);
  const rankNorm = 1 - (rank - 1) / (teamCount - 1);
  const teamPlayed = Math.max(1, input.teamPlayed ?? 16);
  const ppg = input.teamPoints != null ? input.teamPoints / teamPlayed : 1.3;
  const ppgNorm = clamp(ppg / 2.5, 0, 1);
  const clubStr = 0.5 * rankNorm + 0.5 * ppgNorm;

  const possibleMins = teamPlayed * 90;
  const baseline = input.baseline ?? null;
  const evidenceMinutes = baseline ? baseline.evidenceMinutes : input.seasonMinutes;
  const minutesShare = baseline
    ? clamp(baseline.minutesShare, 0, 1)
    : clamp(input.seasonMinutes / possibleMins, 0, 1);
  const logWeightedMin = Math.log(1 + minutesShare * lgStrength * 10);

  // Empirical-Bayes shrinkage on rating (prior 6.75, k = 360 min)
  const rawRating = baseline?.rating ?? input.seasonRating ?? input.recentAvgRating;
  const shrunkRating =
    rawRating != null && evidenceMinutes > 0
      ? (evidenceMinutes * rawRating + 360 * 6.75) / (evidenceMinutes + 360)
      : 6.75;
  const ratingDev = shrunkRating - 6.8;

  // Position-aware shrunk production (prior k = 450 min)
  const w = evidenceMinutes / (evidenceMinutes + 450);
  const rawG90 = baseline
    ? baseline.goalsPer90
    : input.seasonMinutes > 0
      ? (input.seasonGoals * 90) / input.seasonMinutes
      : 0;
  const rawA90 = baseline
    ? baseline.assistsPer90
    : input.seasonMinutes > 0
      ? (input.seasonAssists * 90) / input.seasonMinutes
      : 0;
  const g90 = evidenceMinutes > 0 ? w * Math.min(rawG90, 1.5) : 0;
  const a90 = evidenceMinutes > 0 ? w * Math.min(rawA90, 1.0) : 0;
  let posProd = 0;
  if (input.positionGroup === "FW") posProd = 1.0 * g90 + 0.65 * a90;
  else if (input.positionGroup === "MF") posProd = 1.25 * g90 + 0.9 * a90;
  else if (input.positionGroup === "DF") posProd = 1.5 * g90 + 1.1 * a90;

  // Recent progression trend (only when >= 3 recent played matches exist)
  let progression = 0;
  if (input.recentGamesCount >= 3) {
    const recentMinShare = clamp(
      input.recentMinutes / (input.recentGamesCount * 90),
      0,
      1,
    );
    const ratingTrend =
      input.recentAvgRating != null && input.seasonRating != null
        ? clamp(input.recentAvgRating - input.seasonRating, -0.8, 0.8)
        : 0;
    const minTrend = clamp(recentMinShare - minutesShare, -0.5, 0.5);
    progression = 0.6 * ratingTrend + 0.4 * minTrend;
  }

  const posOffset =
    input.positionGroup === "GK"
      ? MODEL_COEF.pos_GK
      : input.positionGroup === "DF"
        ? MODEL_COEF.pos_DF
        : input.positionGroup === "FW"
          ? MODEL_COEF.pos_FW
          : 0;

  const transferAge =
    MODEL_COEF.ageDev * ageDev +
    MODEL_COEF.ageDev2 * ageDev2 +
    MODEL_COEF.ageOver29 * ageOver29;

  // Transfer fees also price future resale value, which falls steeply with age.
  // Blend the post-peak transfer estimate with a current-performance estimate
  // evaluated at the fitted peak. Demonstrated, minutes-shrunk output determines
  // the weight; at least 25% of the fitted age decline is always retained.
  // The point-in-time fit has a positive ageDev2, so the quadratic has no peak.
  // Applying the v1.1 post-peak blend would pull older players toward teenage values.
  const peakAge =
    MODEL_COEF.ageDev2 < 0
      ? 24 - (5 * MODEL_COEF.ageDev) / (2 * MODEL_COEF.ageDev2)
      : Number.POSITIVE_INFINITY;
  let currentPerformanceWeight = 0;
  let ageAdjustmentLog = 0;
  const olderBlend =
    input.olderPlayerBlend === true &&
    knownAge != null &&
    knownAge > OLDER_PLAYER_BLEND.minAge &&
    input.seasonMinutes > 0;
  if (olderBlend && knownAge != null) {
    const e = Math.max(
      clamp((shrunkRating - CURRENT_PERFORMANCE.baselineRating) / CURRENT_PERFORMANCE.ratingRange, 0, 1),
      clamp(posProd / CURRENT_PERFORMANCE.productionRange, 0, 1),
    );
    const m = clamp(minutesShare / OLDER_PLAYER_BLEND.minutesShareFull, 0, 1);
    currentPerformanceWeight = OLDER_PLAYER_BLEND.maxWeight * e * m;
    const decline = Math.max(0, ageContribution(OLDER_PLAYER_BLEND.referenceAge) - ageContribution(knownAge));
    ageAdjustmentLog = Math.min(OLDER_PLAYER_BLEND.maxAdjustmentLog, currentPerformanceWeight * decline);
  } else if (knownAge != null && age > peakAge) {
    const peakDev = (peakAge - 24) / 5;
    const peakAgeTerm =
      MODEL_COEF.ageDev * peakDev + MODEL_COEF.ageDev2 * peakDev * peakDev;
    const evidence = clamp(
      Math.max(
        (shrunkRating - CURRENT_PERFORMANCE.baselineRating) / CURRENT_PERFORMANCE.ratingRange,
        posProd / CURRENT_PERFORMANCE.productionRange,
      ),
      0,
      1,
    );
    currentPerformanceWeight =
      CURRENT_PERFORMANCE.minWeight +
      (CURRENT_PERFORMANCE.maxWeight - CURRENT_PERFORMANCE.minWeight) * evidence;
    ageAdjustmentLog = currentPerformanceWeight * (peakAgeTerm - transferAge);
  }

  const logV =
    MODEL_COEF.intercept +
    transferAge +
    ageAdjustmentLog +
    posOffset +
    MODEL_COEF.leagueStrengthDev * (lgStrength - 1.0) +
    MODEL_COEF.clubStrength * clubStr +
    MODEL_COEF.logWeightedMin * logWeightedMin +
    MODEL_COEF.ratingDev * ratingDev +
    MODEL_COEF.posProd * posProd +
    MODEL_COEF.progression * progression;

  let val = Math.exp(logV) * MODEL_META.duanSmearing;

  // Sanity layer 1: damp extreme teen values when playing time is limited
  let teenDamped = false;
  if (knownAge != null && knownAge <= 19 && minutesShare < 0.35) {
    val *= 0.45 + 0.55 * (minutesShare / 0.35);
    teenDamped = true;
  }

  // Sanity layer 2: floors & ceilings by league and position
  const floor = input.leagueId != null ? (FLOOR_BY_LEAGUE[input.leagueId] ?? 0.5) : 0.5;
  const ceilingScale =
    input.leagueId != null ? (SYNC_LEAGUE_BY_ID.get(input.leagueId)?.ceilingScale ?? 1) : 1;
  const ceiling = (CEILING_BY_POS[input.positionGroup] ?? 180) * ceilingScale;
  const preClamp = val;
  val = clamp(val, floor, ceiling);
  const clampedBySanity = Math.abs(val - preClamp) > 0.0001;

  return {
    modelValue: round2(val),
    logV: round4(logV),
    leagueStrength: lgStrength,
    clubStrength: round4(clubStr),
    minutesShare: round4(minutesShare),
    shrunkRating: round2(shrunkRating),
    posProd: round4(posProd),
    progression: round4(progression),
    teenDamped,
    clampedBySanity,
    currentPerformanceWeight: round4(currentPerformanceWeight),
    ageAdjustmentLog: round4(ageAdjustmentLog),
  };
}

/**
 * Position-aware recent-5-matches form multiplier P(form), capped at ±10%.
 */
export function formFactor(
  stats: RecentFormInput,
  positionGroup: PositionGroup,
): {
  factor: number;
  detail: DailyValuationResult["formDetail"];
} {
  if (stats.gamesPlayed <= 0) {
    return {
      factor: 1.0,
      detail: {
        gamesPlayed: 0,
        avgRating: null,
        goalsPer90: 0,
        assistsPer90: 0,
        minutesShare: 0,
        cards: 0,
        deltaPct: 0,
      },
    };
  }

  const minutesShare = clamp(stats.totalMinutes / (stats.gamesPlayed * 90), 0, 1);
  const g90 = stats.totalMinutes >= 45 ? (stats.goals * 90) / stats.totalMinutes : 0;
  const a90 = stats.totalMinutes >= 45 ? (stats.assists * 90) / stats.totalMinutes : 0;
  const cards = stats.yellowCards + 2 * stats.redCards;

  const rWeight = positionGroup === "GK" ? 0.035 : 0.03;
  const gWeight =
    positionGroup === "GK"
      ? 0
      : positionGroup === "DF"
        ? 0.022
        : positionGroup === "MF"
          ? 0.018
          : 0.015;
  const aWeight =
    positionGroup === "GK"
      ? 0
      : positionGroup === "DF"
        ? 0.015
        : positionGroup === "MF"
          ? 0.012
          : 0.01;

  const ratingTerm = stats.avgRating != null ? rWeight * (stats.avgRating - 6.8) : 0;
  const rawDelta =
    ratingTerm +
    gWeight * Math.min(g90, 2.5) +
    aWeight * Math.min(a90, 2.0) +
    0.02 * (minutesShare - 0.7) -
    0.01 * cards;
  const clamped = clamp(rawDelta, -0.1, 0.1);

  return {
    factor: round4(1 + clamped),
    detail: {
      gamesPlayed: stats.gamesPlayed,
      avgRating: stats.avgRating == null ? null : round2(stats.avgRating),
      goalsPer90: round2(g90),
      assistsPer90: round2(a90),
      minutesShare: round2(minutesShare),
      cards,
      deltaPct: round2(clamped * 100),
    },
  };
}

/**
 * Sourced news multiplier N(news): only items with source, date, and link,
 * 3-day half-life, capped at ±6%. Returns 1.0 when no reliable match exists.
 */
export function newsFactor(
  items: readonly SourcedNewsInput[],
  asOfDate: string,
): {
  factor: number;
  detail: DailyValuationResult["newsDetail"];
} {
  const asOfMs = Date.parse(`${asOfDate.slice(0, 10)}T23:59:59Z`);
  let totalDelta = 0;
  const used: DailyValuationResult["newsDetail"]["items"] = [];

  for (const item of items) {
    if (!item.source || !item.url || !item.publishedAt || item.impactPct === 0) continue;
    const pubMs = Date.parse(item.publishedAt);
    if (!Number.isFinite(pubMs)) continue;
    const ageDays = Math.max(0, (asOfMs - pubMs) / 86_400_000);
    if (ageDays > 14) continue;
    const decay = Math.pow(0.5, ageDays / 3);
    const decayed = (item.impactPct / 100) * decay;
    totalDelta += decayed;
    used.push({
      headline: item.headline,
      source: item.source,
      url: item.url,
      date: item.publishedAt.slice(0, 10),
      decayedPct: round2(decayed * 100),
    });
  }

  const clamped = clamp(totalDelta, -0.06, 0.06);
  return {
    factor: round4(1 + clamped),
    detail: {
      matchedCount: used.length,
      deltaPct: round2(clamped * 100),
      items: used.slice(0, 5),
    },
  };
}

/**
 * Daily price: close a fraction of the remaining gap to target (snap when the
 * gap is tiny), capped at ±6% per day, floor 0.50 coins.
 */
export function stepDailyPrice(
  prevPrice: number,
  targetPrice: number,
  options: { legacy?: boolean } = {},
): {
  rawNextPrice: number;
  dailyPrice: number;
  changePct: number;
  capped: boolean;
} {
  const base = Math.max(0.5, prevPrice);
  let rawNext = targetPrice;
  if (!options.legacy) {
    const target = Math.max(0.5, targetPrice);
    const gap = target - base;
    rawNext =
      Math.abs(gap) / base < MODEL_META.dailySnapGapPct / 100
        ? target
        : base + gap * MODEL_META.dailyGapFraction;
  }
  const capFrac = MODEL_META.dailyMoveCapPct / 100;
  const minAllowed = base * (1 - capFrac);
  const maxAllowed = base * (1 + capFrac);
  const clamped = clamp(rawNext, minAllowed, maxAllowed);
  // Round toward the previous price so a 2-decimal tick cannot print past ±6%.
  // Example: 1.09 capped at +6% is 1.1554; rounding up to 1.16 is +6.42%.
  let dailyPrice = round2(Math.max(0.5, clamped));
  if (dailyPrice > maxAllowed + 1e-9) dailyPrice = Math.floor(maxAllowed * 100 + 1e-9) / 100;
  if (dailyPrice < minAllowed - 1e-9) dailyPrice = Math.ceil(minAllowed * 100 - 1e-9) / 100;
  // On cheap players a fractional move can round back to the same cent. Move
  // one cent toward the target so the price cannot get stuck short of it.
  if (!options.legacy && dailyPrice === base) {
    const target = round2(Math.max(0.5, targetPrice));
    if (target > base) dailyPrice = Math.min(target, round2(base + 0.01), Math.floor(maxAllowed * 100 + 1e-9) / 100);
    else if (target < base) dailyPrice = Math.max(target, round2(base - 0.01), Math.ceil(minAllowed * 100 - 1e-9) / 100);
  }
  dailyPrice = Math.max(0.5, dailyPrice);
  const capped = rawNext < minAllowed - 0.0001 || rawNext > maxAllowed + 0.0001;
  const changePct = round2(((dailyPrice - base) / base) * 100);
  return {
    rawNextPrice: round2(rawNext),
    dailyPrice,
    changePct,
    capped,
  };
}

/** Live daily rule for a date; an already-published price keeps the rule it was published with. */
export function usesLegacyDailyMove(asOfDate: string, publishedFactors?: unknown, alreadyPublished = false): boolean {
  if (asOfDate.slice(0, 10) < MODEL_META.dailySmoothingStartDate) return true;
  if (!alreadyPublished) return false;
  const factors =
    publishedFactors && typeof publishedFactors === "object" && !Array.isArray(publishedFactors)
      ? (publishedFactors as { dailyGapFraction?: unknown })
      : null;
  return typeof factors?.dailyGapFraction !== "number";
}

/**
 * Full daily valuation for one player:
 *   T = V * P(form) * N(news)
 *   If already valued (prevPrice != null): P_t = stepDailyPrice(prevPrice, T),
 *   closing MODEL_META.dailyGapFraction of the remaining gap.
 *   If first model valuation (prevPrice == null): P_0 = T (smooth opening at model target)
 */
export function evaluatePlayerDaily(input: {
  modelInput: ModelValueInput;
  recentForm: RecentFormInput;
  newsItems: readonly SourcedNewsInput[];
  prevPrice: number | null;
  asOfDate: string;
  legacyDailyMove?: boolean;
  /** Damped model value for a player unused this season. Ignored when not below the computed V. */
  dampedModelValue?: number | null;
  unusedDampingDetail?: DailyValuationResult["unusedDamping"];
  /** Allow the adjusted value to be above the computed V (injury-aware anchor and fee blend). */
  allowModelValueIncrease?: boolean;
}): DailyValuationResult {
  const legacyDailyMove = input.legacyDailyMove ?? usesLegacyDailyMove(input.asOfDate);
  const undampedComponents = computeExchangeXIValue(input.modelInput);
  const damped =
    input.dampedModelValue != null &&
    Number.isFinite(input.dampedModelValue) &&
    (input.allowModelValueIncrease
      ? Math.abs(input.dampedModelValue - undampedComponents.modelValue) > 0.0001
      : input.dampedModelValue < undampedComponents.modelValue);
  const modelComponents = damped
    ? { ...undampedComponents, modelValue: Math.round(Math.max(0.5, input.dampedModelValue!) * 100) / 100 }
    : undampedComponents;
  const { factor: p, detail: formDetail } = formFactor(
    input.recentForm,
    input.modelInput.positionGroup,
  );
  const { factor: n, detail: newsDetail } = newsFactor(
    input.newsItems,
    input.asOfDate,
  );
  const targetPrice = round2(Math.max(0.5, modelComponents.modelValue * p * n));

  if (input.prevPrice == null || input.prevPrice <= 0) {
    return {
      modelVersion: MODEL_META.version,
      modelValue: modelComponents.modelValue,
      modelComponents,
      formFactor: p,
      formDetail,
      newsFactor: n,
      newsDetail,
      targetPrice,
      prevPrice: targetPrice,
      rawNextPrice: targetPrice,
      dailyPrice: targetPrice,
      changePct: 0,
      capped: false,
      ...(legacyDailyMove ? {} : { dailyGapFraction: MODEL_META.dailyGapFraction }),
      ...(damped && input.unusedDampingDetail ? { unusedDamping: input.unusedDampingDetail } : {}),
    };
  }

  const stepped = stepDailyPrice(input.prevPrice, targetPrice, { legacy: legacyDailyMove });
  return {
    modelVersion: MODEL_META.version,
    modelValue: modelComponents.modelValue,
    modelComponents,
    formFactor: p,
    formDetail,
    newsFactor: n,
    newsDetail,
    targetPrice,
    prevPrice: round2(input.prevPrice),
    rawNextPrice: stepped.rawNextPrice,
    dailyPrice: stepped.dailyPrice,
    changePct: stepped.changePct,
    capped: stepped.capped,
    ...(legacyDailyMove ? {} : { dailyGapFraction: MODEL_META.dailyGapFraction }),
      ...(damped && input.unusedDampingDetail ? { unusedDamping: input.unusedDampingDetail } : {}),
  };
}

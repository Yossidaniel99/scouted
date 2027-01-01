import { cache } from "react";
import { asNumber, sql } from "./db";
import { ACHIEVEMENTS, type AchievementDef } from "./achievements-catalog";
import { assignLineup, parseFormation } from "./lineup";
import { insertNotification } from "./notifications";
import { userVsIndex } from "./exchange-index";
import { bonusNetFor } from "./cash-ledger";
import { tradingReturn } from "./trading-return";
import { STARTING_CASH } from "./format";

export const HUMAN_TOP_10_MIN_HUMANS = 50;

export type AchievementView = AchievementDef & {
  progress: number;
  unlocked: boolean;
  unlockedAt: string | null;
};

export type AchievementCabinet = {
  unlockedCount: number;
  total: number;
  items: AchievementView[];
  newlyUnlocked: AchievementView[];
};

type ProgressMap = Record<string, number>;

type StoredAchievement = {
  achievement_id: string;
  progress: number;
  target: number;
  unlocked_at: string | Date | null;
};

async function tableExists(name: string): Promise<boolean> {
  const rows = await sql<{ ok: number }>(
    "select 1 as ok from information_schema.tables where table_name = $1 limit 1",
    [name],
  );
  return Boolean(rows[0]);
}

async function collectProgress(userId: number): Promise<ProgressMap> {
  const progress: ProgressMap = {};
  for (const def of ACHIEVEMENTS) progress[def.id] = 0;

  const duelsReady = await tableExists("duels");

  const [
    tradeRows,
    profitSell,
    holdings,
    userRows,
    wonderkid,
    recovered,
    scoutRows,
    callDayRows,
    callTotals,
    loginRows,
    perfect,
    rare,
    hundred,
    leagueJoin,
    leagueCreate,
    humanRank,
    humanCountRows,
    podium,
    duelRows,
  ] = await Promise.all([
    sql<{ trades: string | number; sells: string | number }>(
      `select
         count(*) as trades,
         count(*) filter (where side = 'sell') as sells
       from trades where user_id = $1`,
      [userId],
    ),
    sql<{ ok: number }>(
      `select 1 as ok
       from trades s
       where s.user_id = $1 and s.side = 'sell'
         and s.price > (
           select b.price from trades b
           where b.user_id = s.user_id and b.player_id = s.player_id and b.side = 'buy' and b.created_at <= s.created_at
           order by b.created_at desc
           limit 1
         )
       limit 1`,
      [userId],
    ),
    sql<{
      player_id: string;
      shares: string | number;
      avg_cost: string | number;
      current_price: string | number;
      position_group: "GK" | "DF" | "MF" | "FW";
    }>(
      `select h.player_id, h.shares, h.avg_cost, p.current_price, p.position_group
       from holdings h
       join players p on p.id = h.player_id
       where h.user_id = $1`,
      [userId],
    ),
    sql<{
      cash: string | number;
      formation: string | null;
      created_at: string | Date;
    }>("select cash, formation, created_at from users where id = $1", [userId]),
    sql<{ ok: number }>(
      `select 1 as ok
       from trades t
       join players p on p.id = t.player_id
       where t.user_id = $1
         and t.side = 'buy'
         and p.age is not null and p.age <= 21
         and (
           p.current_price >= t.price * 1.3
           or exists (
             select 1 from price_history h
             where h.player_id = t.player_id
               and h.price_date >= t.created_at::date
               and h.price >= t.price * 1.3
           )
         )
       limit 1`,
      [userId],
    ),
    sql<{ ok: number }>(
      `select 1 as ok
       from holdings h
       join players p on p.id = h.player_id
       join lateral (
         select min(t.created_at) as bought_on
         from trades t
         where t.user_id = h.user_id and t.player_id = h.player_id and t.side = 'buy'
       ) b on b.bought_on is not null
       join lateral (
         select
           min(ph.price_date) filter (where ph.price < h.avg_cost) as dipped_on,
           max(ph.price_date) filter (where ph.price >= h.avg_cost) as recovered_on
         from price_history ph
         where ph.player_id = h.player_id
           and ph.price_date >= (b.bought_on::date)
       ) path on true
       where h.user_id = $1
         and h.avg_cost > 0
         and path.dipped_on is not null
         and path.recovered_on is not null
         and path.recovered_on > path.dipped_on
         and p.current_price >= h.avg_cost
       limit 1`,
      [userId],
    ),
    sql<{ cnt: string | number }>(
      "select count(*) as cnt from daily_scout_reveals where user_id = $1",
      [userId],
    ),
    sql<{ cnt: string | number }>(
      "select count(*) as cnt from daily_calls where user_id = $1",
      [userId],
    ),
    sql<{ best_streak: number }>(
      "select best_streak from daily_call_totals where user_id = $1",
      [userId],
    ),
    sql<{ streak_count: number }>(
      "select streak_count from login_streaks where user_id = $1",
      [userId],
    ),
    sql<{ ok: number }>(
      `select 1 as ok from daily_calls c
       where c.user_id = $1 and c.score is not null
         and (select count(*) from daily_call_picks p where p.user_id = c.user_id and p.day_key = c.day_key and p.correct = true) = 3
       limit 1`,
      [userId],
    ),
    sql<{ ok: number }>(
      `select 1 as ok from daily_call_picks
       where user_id = $1 and correct = true and rarity_mult >= 5
       limit 1`,
      [userId],
    ),
    sql<{ ok: number }>(
      "select 1 as ok from daily_calls where user_id = $1 and score >= 100 limit 1",
      [userId],
    ),
    sql<{ cnt: string | number }>(
      `select count(*) as cnt
       from friend_league_members m
       join friend_leagues l on l.id = m.league_id
       where m.user_id = $1 and l.owner_user_id <> $1`,
      [userId],
    ),
    sql<{ cnt: string | number }>(
      "select count(*) as cnt from friend_leagues where owner_user_id = $1",
      [userId],
    ),
    sql<{ human_rank_value: number | null }>(
      "select human_rank_value from trader_standings where user_id = $1",
      [userId],
    ),
    sql<{ cnt: string | number }>(
      "select count(*) as cnt from trader_standings where is_bot = false",
    ),
    sql<{ ok: number }>(
      `select 1 as ok
       from season_entries e
       join seasons s on s.id = e.season_id
       where e.user_id = $1 and s.kind = 'weekly' and s.status = 'closed'
         and e.final_rank is not null and e.final_rank <= 3
       limit 1`,
      [userId],
    ),
    duelsReady
      ? sql<{ created: string | number; joined: string | number; wins: string | number }>(
          `select
             (select count(*) from duels where creator_user_id = $1) as created,
             (select count(*) from duels where opponent_user_id = $1) as joined,
             (select count(*) from duels where winner_user_id = $1 and status = 'closed') as wins`,
          [userId],
        )
      : Promise.resolve([] as Array<{ created: string | number; joined: string | number; wins: string | number }>),
  ]);

  const trades = asNumber(tradeRows[0]?.trades ?? 0);
  const sells = asNumber(tradeRows[0]?.sells ?? 0);
  progress.first_trade = Math.min(1, trades);
  progress.first_sell = Math.min(1, sells);
  progress.ten_trades = Math.min(10, trades);
  progress.fifty_trades = Math.min(50, trades);
  progress.profit_sell = profitSell[0] ? 1 : 0;
  progress.hold_five = Math.min(5, holdings.length);
  progress.hold_fifteen = Math.min(15, holdings.length);

  const cash = asNumber(userRows[0]?.cash ?? 0);
  const holdingsValue = holdings.reduce(
    (sum, row) => sum + asNumber(row.shares) * asNumber(row.current_price),
    0,
  );
  const bonusNet = await bonusNetFor(userId);
  const returns = tradingReturn({ cash, holdingsValue, bonusNet });
  progress.portfolio_plus_10 = returns.pnlPct >= 10 ? 1 : 0;
  progress.portfolio_plus_25 = returns.pnlPct >= 25 ? 1 : 0;
  progress.portfolio_plus_50 = returns.pnlPct >= 50 ? 1 : 0;
  progress.half_invested = holdingsValue >= STARTING_CASH / 2 ? 1 : 0;
  progress.player_plus_20 = holdings.some((row) => {
    const cost = asNumber(row.avg_cost);
    return cost > 0 && asNumber(row.current_price) >= cost * 1.2;
  })
    ? 1
    : 0;

  const lineup = assignLineup(
    holdings.map((row) => ({
      playerId: row.player_id,
      positionGroup: row.position_group,
      value: asNumber(row.shares) * asNumber(row.current_price),
    })),
    parseFormation(userRows[0]?.formation),
  );
  progress.full_xi = lineup.starters.filter((slot) => slot.holding).length;

  const vsIndex = await userVsIndex({
    startedAt: userRows[0]?.created_at ?? new Date(),
    userReturnPct: returns.pnlPct,
  }).catch(() => null);
  progress.beat_index = vsIndex?.beating ? 1 : 0;
  progress.wonderkid_scout = wonderkid[0] ? 1 : 0;
  progress.hold_recover = recovered[0] ? 1 : 0;
  progress.first_scout = Math.min(1, asNumber(scoutRows[0]?.cnt ?? 0));

  const callDays = asNumber(callDayRows[0]?.cnt ?? 0);
  progress.first_call = Math.min(1, callDays);
  progress.calls_10 = Math.min(10, callDays);
  progress.calls_50 = Math.min(50, callDays);
  progress.calls_week = Math.min(7, callDays);

  const bestCallStreak = callTotals[0]?.best_streak ?? 0;
  progress.call_streak_3 = Math.min(3, bestCallStreak);
  progress.call_streak_7 = Math.min(7, bestCallStreak);
  progress.call_streak_30 = Math.min(30, bestCallStreak);

  const loginStreak = loginRows[0]?.streak_count ?? 0;
  progress.login_streak_3 = Math.min(3, loginStreak);
  progress.login_streak_7 = Math.min(7, loginStreak);
  progress.perfect_call = perfect[0] ? 1 : 0;
  progress.rare_call = rare[0] ? 1 : 0;
  progress.call_day_100 = hundred[0] ? 1 : 0;
  progress.join_league = Math.min(1, asNumber(leagueJoin[0]?.cnt ?? 0));
  progress.create_league = Math.min(1, asNumber(leagueCreate[0]?.cnt ?? 0));

  if (duelRows[0]) {
    progress.create_duel = Math.min(1, asNumber(duelRows[0].created));
    progress.join_duel = Math.min(1, asNumber(duelRows[0].joined));
    const wins = asNumber(duelRows[0].wins);
    progress.win_duel = Math.min(1, wins);
    progress.duel_wins_3 = Math.min(3, wins);
    progress.duel_wins_10 = Math.min(10, wins);
  }

  const rankedHumans = asNumber(humanCountRows[0]?.cnt ?? 0);
  progress.human_top_10 =
    rankedHumans >= HUMAN_TOP_10_MIN_HUMANS &&
    humanRank[0]?.human_rank_value != null &&
    humanRank[0].human_rank_value <= 10
      ? 1
      : 0;
  progress.weekly_podium = podium[0] ? 1 : 0;

  return progress;
}

async function persistAchievement(input: {
  userId: number;
  def: AchievementDef;
  value: number;
  unlocked: boolean;
  existing: StoredAchievement | undefined;
  newlyUnlocked: AchievementView[];
  notify: boolean;
}): Promise<void> {
  const { userId, def, value, unlocked, existing, newlyUnlocked, notify } = input;
  const alreadyUnlocked = Boolean(existing?.unlocked_at);
  const nextUnlocked = unlocked || alreadyUnlocked;
  const unchanged =
    existing &&
    existing.progress === value &&
    existing.target === def.target &&
    Boolean(existing.unlocked_at) === nextUnlocked;
  if (unchanged) return;

  await sql(
    `insert into user_achievements (user_id, achievement_id, progress, target, unlocked_at, updated_at)
     values ($1, $2, $3, $4, case when $5 then now() else null end, now())
     on conflict (user_id, achievement_id) do update set
       progress = excluded.progress,
       target = excluded.target,
       unlocked_at = coalesce(user_achievements.unlocked_at, excluded.unlocked_at),
       updated_at = now()`,
    [userId, def.id, value, def.target, nextUnlocked],
  );
  if (nextUnlocked && !alreadyUnlocked) {
    newlyUnlocked.push({
      ...def,
      progress: value,
      unlocked: true,
      unlockedAt: new Date().toISOString(),
    });
    if (notify) {
      await insertNotification({
        userId,
        kind: "achievement_unlock",
        title: `Trophy unlocked: ${def.title}`,
        body: def.detail,
        href: "/portfolio",
        dedupeKey: `trophy:${def.id}`,
      }).catch(() => undefined);
    }
  }
}

export async function evaluateAchievements(userId: number): Promise<AchievementCabinet> {
  const human = await sql<{ is_bot: boolean; is_house: boolean; deleted_at: string | Date | null }>(
    "select is_bot, is_house, deleted_at from users where id = $1",
    [userId],
  );
  if (!human[0] || human[0].is_bot || human[0].is_house || human[0].deleted_at) {
    return { unlockedCount: 0, total: ACHIEVEMENTS.length, items: [], newlyUnlocked: [] };
  }

  const [progress, stored] = await Promise.all([
    collectProgress(userId),
    sql<StoredAchievement>(
      "select achievement_id, progress, target, unlocked_at from user_achievements where user_id = $1",
      [userId],
    ),
  ]);
  const byId = new Map(stored.map((row) => [row.achievement_id, row]));
  const newlyUnlocked: AchievementView[] = [];

  for (const def of ACHIEVEMENTS) {
    if (def.id === "ten_trophies" || def.id === "twenty_trophies") continue;
    const value = Math.max(0, Math.min(def.target, progress[def.id] ?? 0));
    await persistAchievement({
      userId,
      def,
      value,
      unlocked: value >= def.target,
      existing: byId.get(def.id),
      newlyUnlocked,
      notify: true,
    });
  }

  const unlockedCountRows = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from user_achievements where user_id = $1 and unlocked_at is not null and achievement_id not in ('ten_trophies', 'twenty_trophies')",
    [userId],
  );
  const unlockedCount = asNumber(unlockedCountRows[0]?.cnt ?? 0);
  const storedAfter = await sql<StoredAchievement>(
    "select achievement_id, progress, target, unlocked_at from user_achievements where user_id = $1 and achievement_id in ('ten_trophies', 'twenty_trophies')",
    [userId],
  );
  const afterById = new Map(storedAfter.map((row) => [row.achievement_id, row]));
  for (const id of ["ten_trophies", "twenty_trophies"] as const) {
    const def = ACHIEVEMENTS.find((row) => row.id === id)!;
    const value = Math.min(def.target, unlockedCount);
    await persistAchievement({
      userId,
      def,
      value,
      unlocked: value >= def.target,
      existing: afterById.get(id) ?? byId.get(id),
      newlyUnlocked,
      notify: false,
    });
  }

  return readAchievementCabinet(userId, newlyUnlocked);
}

export const evaluateAchievementsForRequest = cache(evaluateAchievements);

export async function readAchievementCabinet(
  userId: number,
  newlyUnlocked: AchievementView[] = [],
): Promise<AchievementCabinet> {
  const rows = await sql<{
    achievement_id: string;
    progress: number;
    unlocked_at: string | Date | null;
  }>(
    "select achievement_id, progress, unlocked_at from user_achievements where user_id = $1",
    [userId],
  );
  const byId = new Map(rows.map((row) => [row.achievement_id, row]));
  const items = ACHIEVEMENTS.map((def) => {
    const stored = byId.get(def.id);
    return {
      ...def,
      progress: stored?.progress ?? 0,
      unlocked: Boolean(stored?.unlocked_at),
      unlockedAt: stored?.unlocked_at
        ? stored.unlocked_at instanceof Date
          ? stored.unlocked_at.toISOString()
          : String(stored.unlocked_at)
        : null,
    };
  });
  return {
    unlockedCount: items.filter((item) => item.unlocked).length,
    total: items.length,
    items,
    newlyUnlocked,
  };
}

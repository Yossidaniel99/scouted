import { asNumber, sql } from "./db";
import { ACHIEVEMENTS, type AchievementDef } from "./achievements-catalog";
import { assignLineup, parseFormation } from "./lineup";
import { STARTING_CASH } from "./format";
import { insertNotification } from "./notifications";
import { userVsIndex } from "./exchange-index";

function dayKey(value: string | Date): string {
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, "0");
    const d = String(value.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }
  return String(value).slice(0, 10);
}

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

async function tableExists(name: string): Promise<boolean> {
  const rows = await sql<{ ok: number }>(
    "select 1 as ok from information_schema.tables where table_name = $1 limit 1",
    [name],
  );
  return Boolean(rows[0]);
}

async function countSql(text: string, params: unknown[]): Promise<number> {
  const rows = await sql<{ cnt: string | number }>(text, params);
  return asNumber(rows[0]?.cnt ?? 0);
}

async function collectProgress(userId: number): Promise<ProgressMap> {
  const progress: ProgressMap = {};
  for (const def of ACHIEVEMENTS) progress[def.id] = 0;

  const trades = await countSql("select count(*) as cnt from trades where user_id = $1", [userId]);
  const sells = await countSql(
    "select count(*) as cnt from trades where user_id = $1 and side = 'sell'",
    [userId],
  );
  progress.first_trade = Math.min(1, trades);
  progress.first_sell = Math.min(1, sells);
  progress.ten_trades = Math.min(10, trades);
  progress.fifty_trades = Math.min(50, trades);

  const profitSell = await sql<{ ok: number }>(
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
  );
  progress.profit_sell = profitSell[0] ? 1 : 0;

  const holdings = await sql<{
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
  );
  progress.hold_five = Math.min(5, holdings.length);
  progress.hold_fifteen = Math.min(15, holdings.length);

  const user = await sql<{
    cash: string | number;
    formation: string | null;
    created_at: string | Date;
    portfolio_value: string | number | null;
  }>("select cash, formation, created_at, portfolio_value from users where id = $1", [userId]);
  const cash = asNumber(user[0]?.cash ?? 0);
  const holdingsValue = holdings.reduce(
    (sum, row) => sum + asNumber(row.shares) * asNumber(row.current_price),
    0,
  );
  const totalValue = cash + holdingsValue;
  const pnlPct = STARTING_CASH > 0 ? ((totalValue - STARTING_CASH) / STARTING_CASH) * 100 : 0;
  progress.portfolio_plus_10 = pnlPct >= 10 ? 1 : 0;
  progress.portfolio_plus_25 = pnlPct >= 25 ? 1 : 0;
  progress.portfolio_plus_50 = pnlPct >= 50 ? 1 : 0;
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
    parseFormation(user[0]?.formation),
  );
  progress.full_xi = lineup.starters.filter((slot) => slot.holding).length;

  const vsIndex = await userVsIndex({
    startedAt: user[0]?.created_at ?? new Date(),
    userReturnPct: pnlPct,
  }).catch(() => null);
  progress.beat_index = vsIndex?.beating ? 1 : 0;

  const wonderkid = await sql<{ ok: number }>(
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
  );
  progress.wonderkid_scout = wonderkid[0] ? 1 : 0;

  let recovered = 0;
  for (const holding of holdings) {
    const cost = asNumber(holding.avg_cost);
    if (!(cost > 0)) continue;
    const firstBuy = await sql<{ bought_on: string | Date }>(
      `select min(created_at) as bought_on
       from trades
       where user_id = $1 and player_id = $2 and side = 'buy'`,
      [userId, holding.player_id],
    );
    if (!firstBuy[0]?.bought_on) continue;
    const path = await sql<{ dipped_on: string | Date | null; recovered_on: string | Date | null }>(
      `select
         min(price_date) filter (where price < $3) as dipped_on,
         max(price_date) filter (where price >= $3) as recovered_on
       from price_history
       where player_id = $1 and price_date >= $2::date`,
      [holding.player_id, dayKey(firstBuy[0].bought_on), cost],
    );
    const dippedOn = path[0]?.dipped_on ? dayKey(path[0].dipped_on) : null;
    const recoveredOn = path[0]?.recovered_on ? dayKey(path[0].recovered_on) : null;
    if (dippedOn && recoveredOn && recoveredOn > dippedOn && asNumber(holding.current_price) >= cost) {
      recovered = 1;
      break;
    }
  }
  progress.hold_recover = recovered;

  progress.first_scout = Math.min(
    1,
    await countSql("select count(*) as cnt from daily_scout_reveals where user_id = $1", [userId]),
  );

  const callDays = await countSql("select count(*) as cnt from daily_calls where user_id = $1", [userId]);
  progress.first_call = Math.min(1, callDays);
  progress.calls_10 = Math.min(10, callDays);
  progress.calls_50 = Math.min(50, callDays);
  progress.calls_week = Math.min(7, callDays);

  const totals = await sql<{ best_streak: number }>(
    "select best_streak from daily_call_totals where user_id = $1",
    [userId],
  );
  const bestCallStreak = totals[0]?.best_streak ?? 0;
  progress.call_streak_3 = Math.min(3, bestCallStreak);
  progress.call_streak_7 = Math.min(7, bestCallStreak);
  progress.call_streak_30 = Math.min(30, bestCallStreak);

  const login = await sql<{ streak_count: number }>(
    "select streak_count from login_streaks where user_id = $1",
    [userId],
  );
  const loginStreak = login[0]?.streak_count ?? 0;
  progress.login_streak_3 = Math.min(3, loginStreak);
  progress.login_streak_7 = Math.min(7, loginStreak);

  const perfect = await sql<{ ok: number }>(
    `select 1 as ok from daily_calls c
     where c.user_id = $1 and c.score is not null
       and (select count(*) from daily_call_picks p where p.user_id = c.user_id and p.day_key = c.day_key and p.correct = true) = 3
     limit 1`,
    [userId],
  );
  progress.perfect_call = perfect[0] ? 1 : 0;

  const rare = await sql<{ ok: number }>(
    `select 1 as ok from daily_call_picks
     where user_id = $1 and correct = true and rarity_mult >= 5
     limit 1`,
    [userId],
  );
  progress.rare_call = rare[0] ? 1 : 0;

  const hundred = await sql<{ ok: number }>(
    "select 1 as ok from daily_calls where user_id = $1 and score >= 100 limit 1",
    [userId],
  );
  progress.call_day_100 = hundred[0] ? 1 : 0;

  progress.join_league = Math.min(
    1,
    await countSql("select count(*) as cnt from friend_league_members where user_id = $1", [userId]),
  );
  progress.create_league = Math.min(
    1,
    await countSql("select count(*) as cnt from friend_leagues where owner_user_id = $1", [userId]),
  );

  if (await tableExists("duels")) {
    progress.create_duel = Math.min(
      1,
      await countSql("select count(*) as cnt from duels where creator_user_id = $1", [userId]),
    );
    progress.join_duel = Math.min(
      1,
      await countSql(
        "select count(*) as cnt from duels where creator_user_id = $1 or opponent_user_id = $1",
        [userId],
      ),
    );
    const wins = await countSql(
      "select count(*) as cnt from duels where winner_user_id = $1 and status = 'closed'",
      [userId],
    );
    progress.win_duel = Math.min(1, wins);
    progress.duel_wins_3 = Math.min(3, wins);
    progress.duel_wins_10 = Math.min(10, wins);
  }

  const humanRank = await sql<{ human_rank_value: number | null }>(
    "select human_rank_value from trader_standings where user_id = $1",
    [userId],
  );
  progress.human_top_10 =
    humanRank[0]?.human_rank_value != null && humanRank[0].human_rank_value <= 10 ? 1 : 0;

  const podium = await sql<{ ok: number }>(
    `select 1 as ok
     from season_entries e
     join seasons s on s.id = e.season_id
     where e.user_id = $1 and s.kind = 'weekly' and s.status = 'closed'
       and e.final_rank is not null and e.final_rank <= 3
     limit 1`,
    [userId],
  );
  progress.weekly_podium = podium[0] ? 1 : 0;

  return progress;
}

export async function evaluateAchievements(userId: number): Promise<AchievementCabinet> {
  const human = await sql<{ is_bot: boolean; is_house: boolean; deleted_at: string | Date | null }>(
    "select is_bot, is_house, deleted_at from users where id = $1",
    [userId],
  );
  if (!human[0] || human[0].is_bot || human[0].is_house || human[0].deleted_at) {
    return { unlockedCount: 0, total: ACHIEVEMENTS.length, items: [], newlyUnlocked: [] };
  }

  const progress = await collectProgress(userId);
  const newlyUnlocked: AchievementView[] = [];

  for (const def of ACHIEVEMENTS) {
    if (def.id === "ten_trophies" || def.id === "twenty_trophies") continue;
    const value = Math.max(0, Math.min(def.target, progress[def.id] ?? 0));
    const unlocked = value >= def.target;
    const existing = await sql<{ unlocked_at: string | Date | null }>(
      "select unlocked_at from user_achievements where user_id = $1 and achievement_id = $2",
      [userId, def.id],
    );
    await sql(
      `insert into user_achievements (user_id, achievement_id, progress, target, unlocked_at, updated_at)
       values ($1, $2, $3, $4, case when $5 then now() else null end, now())
       on conflict (user_id, achievement_id) do update set
         progress = excluded.progress,
         target = excluded.target,
         unlocked_at = coalesce(user_achievements.unlocked_at, excluded.unlocked_at),
         updated_at = now()`,
      [userId, def.id, value, def.target, unlocked],
    );
    if (unlocked && !existing[0]?.unlocked_at) {
      newlyUnlocked.push({
        ...def,
        progress: value,
        unlocked: true,
        unlockedAt: new Date().toISOString(),
      });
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

  const unlockedCountRows = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from user_achievements where user_id = $1 and unlocked_at is not null",
    [userId],
  );
  const unlockedCount = asNumber(unlockedCountRows[0]?.cnt ?? 0);
  for (const id of ["ten_trophies", "twenty_trophies"] as const) {
    const def = ACHIEVEMENTS.find((row) => row.id === id)!;
    const value = Math.min(def.target, unlockedCount);
    const unlocked = value >= def.target;
    const existing = await sql<{ unlocked_at: string | Date | null }>(
      "select unlocked_at from user_achievements where user_id = $1 and achievement_id = $2",
      [userId, id],
    );
    await sql(
      `insert into user_achievements (user_id, achievement_id, progress, target, unlocked_at, updated_at)
       values ($1, $2, $3, $4, case when $5 then now() else null end, now())
       on conflict (user_id, achievement_id) do update set
         progress = excluded.progress,
         target = excluded.target,
         unlocked_at = coalesce(user_achievements.unlocked_at, excluded.unlocked_at),
         updated_at = now()`,
      [userId, id, value, def.target, unlocked],
    );
    if (unlocked && !existing[0]?.unlocked_at) {
      newlyUnlocked.push({
        ...def,
        progress: value,
        unlocked: true,
        unlockedAt: new Date().toISOString(),
      });
    }
  }

  return readAchievementCabinet(userId, newlyUnlocked);
}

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

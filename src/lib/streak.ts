import { asNumber, sql, withTransaction } from "./db";
import { dayKeyInZone, DEFAULT_DAY_ZONE, isValidTimeZone, previousDayKey } from "./day-key";
import { round6 } from "./format";

/** Play-money coins. 0.1 = €100K, 0.5 = €500K. */
export const STREAK_BONUS_COINS = [0, 0.1, 0.15, 0.2, 0.3, 0.4, 0.45, 0.5] as const;

export function streakBonusCoins(streakDay: number): number {
  if (streakDay >= 7) return 0.5;
  return STREAK_BONUS_COINS[Math.max(1, streakDay)] ?? 0.1;
}

export type StreakView = {
  streakCount: number;
  lastClaimDay: string | null;
  todayKey: string;
  claimedToday: boolean;
  nextBonusCoins: number;
  timeZone: string;
};

export async function readStreak(userId: number, timeZone?: string | null): Promise<StreakView> {
  const rows = await sql<{
    streak_count: number;
    last_claim_day: string | null;
    time_zone: string;
  }>("select streak_count, last_claim_day, time_zone from login_streaks where user_id = $1", [userId]);
  const zone = isValidTimeZone(timeZone) ? timeZone : rows[0]?.time_zone || DEFAULT_DAY_ZONE;
  const todayKey = dayKeyInZone(new Date(), zone);
  const last = rows[0]?.last_claim_day ?? null;
  const claimedToday = last === todayKey;
  let streakCount = rows[0]?.streak_count ?? 0;
  if (last && last !== todayKey && last !== previousDayKey(todayKey)) {
    streakCount = 0;
  }
  const nextDay = claimedToday ? streakCount : streakCount + 1;
  return {
    streakCount: claimedToday ? streakCount : streakCount,
    lastClaimDay: last,
    todayKey,
    claimedToday,
    nextBonusCoins: streakBonusCoins(nextDay),
    timeZone: zone,
  };
}

export async function claimStreak(userId: number, timeZone?: string | null): Promise<StreakView & { credited: number }> {
  const zone = isValidTimeZone(timeZone) ? timeZone : DEFAULT_DAY_ZONE;
  const todayKey = dayKeyInZone(new Date(), zone);
  return withTransaction(async (tx) => {
    await tx.query("select id from users where id = $1 for update", [userId]);
    const existing = await tx.query<{
      streak_count: number;
      last_claim_day: string | null;
    }>("select streak_count, last_claim_day from login_streaks where user_id = $1 for update", [userId]);
    const last = existing.rows[0]?.last_claim_day ?? null;
    if (last === todayKey) {
      throw new Error("Streak already claimed today");
    }
    const continued = last === previousDayKey(todayKey);
    const streakCount = continued ? (existing.rows[0]?.streak_count ?? 0) + 1 : 1;
    const credited = round6(streakBonusCoins(streakCount));
    await tx.query(
      `insert into login_streaks (user_id, streak_count, last_claim_day, time_zone, updated_at)
       values ($1, $2, $3, $4, now())
       on conflict (user_id) do update set
         streak_count = excluded.streak_count,
         last_claim_day = excluded.last_claim_day,
         time_zone = excluded.time_zone,
         updated_at = now()`,
      [userId, streakCount, todayKey, zone],
    );
    await tx.query(
      `insert into cash_ledger (user_id, kind, amount, note)
       values ($1, 'bonus', $2, $3)`,
      [userId, credited, `Daily streak day ${streakCount}`],
    );
    await tx.query("update users set cash = cash + $2 where id = $1", [userId, credited]);
    return {
      streakCount,
      lastClaimDay: todayKey,
      todayKey,
      claimedToday: true,
      nextBonusCoins: streakBonusCoins(streakCount + 1),
      timeZone: zone,
      credited,
    };
  });
}

export async function usersMissingStreakClaim(dayKey: string): Promise<number[]> {
  const rows = await sql<{ id: string | number }>(
    `select u.id
     from users u
     left join login_streaks s on s.user_id = u.id
     where u.is_bot = false and u.is_house = false and u.deleted_at is null
       and (s.last_claim_day is distinct from $1)`,
    [dayKey],
  );
  return rows.map((row) => asNumber(row.id));
}

import { asNumber, sql } from "./db";
import { dayKeyInZone, previousDayKey } from "./day-key";

export type PlayStreakView = {
  streakCount: number;
  lastPlayDay: string | null;
  todayKey: string;
  playedToday: boolean;
  freezeAvailable: number;
  daysToNextFreeze: number;
};

async function backfillPlayDays(userId: number): Promise<void> {
  const callDays = await sql<{ day_key: string }>(
    "select day_key from daily_calls where user_id = $1",
    [userId],
  );
  for (const row of callDays) {
    await sql(
      `insert into play_days (user_id, day_key, source)
       values ($1, $2, 'daily_call')
       on conflict do nothing`,
      [userId, row.day_key],
    );
  }
  const trades = await sql<{ created_at: string | Date }>(
    "select created_at from trades where user_id = $1",
    [userId],
  );
  for (const row of trades) {
    const at = row.created_at instanceof Date ? row.created_at : new Date(row.created_at);
    if (Number.isNaN(at.getTime())) continue;
    await sql(
      `insert into play_days (user_id, day_key, source)
       values ($1, $2, 'trade')
       on conflict do nothing`,
      [userId, dayKeyInZone(at)],
    );
  }
}

function streakEndingOn(days: string[], lastDay: string): number {
  const set = new Set(days);
  let streak = 0;
  let cursor = lastDay;
  while (set.has(cursor)) {
    streak += 1;
    cursor = previousDayKey(cursor);
  }
  return streak;
}

async function repairMissingPlayStreak(userId: number): Promise<void> {
  await backfillPlayDays(userId);
  const todayKey = dayKeyInZone(new Date());
  const existing = await sql<{ streak_count: number; last_play_day: string | null }>(
    "select streak_count, last_play_day from play_streaks where user_id = $1",
    [userId],
  );
  const stored = existing[0];
  if (stored && stored.streak_count > 0) return;

  const rows = await sql<{ day_key: string }>(
    "select day_key from play_days where user_id = $1 order by day_key asc",
    [userId],
  );
  const days = rows.map((row) => row.day_key);
  const last = days[days.length - 1] ?? null;
  if (!last) return;
  const yesterday = previousDayKey(todayKey);
  if (last !== todayKey && last !== yesterday) return;
  const streak = streakEndingOn(days, last);
  await sql(
    `insert into play_streaks (
       user_id, streak_count, last_play_day, freeze_available, days_since_freeze, updated_at
     ) values ($1, $2, $3, 0, $2, now())
     on conflict (user_id) do update set
       streak_count = excluded.streak_count,
       last_play_day = excluded.last_play_day,
       updated_at = now()
     where play_streaks.streak_count = 0`,
    [userId, streak, last],
  );
}

export async function readPlayStreak(userId: number): Promise<PlayStreakView> {
  await repairMissingPlayStreak(userId).catch(() => undefined);
  const todayKey = dayKeyInZone(new Date());
  const rows = await sql<{
    streak_count: number;
    last_play_day: string | null;
    freeze_available: number;
    days_since_freeze: number;
  }>(
    "select streak_count, last_play_day, freeze_available, days_since_freeze from play_streaks where user_id = $1",
    [userId],
  );
  const row = rows[0];
  let streakCount = row?.streak_count ?? 0;
  const last = row?.last_play_day ?? null;
  if (last && last !== todayKey && last !== previousDayKey(todayKey)) {
    const twoDaysAgo = previousDayKey(previousDayKey(todayKey));
    if (!(last === twoDaysAgo && (row?.freeze_available ?? 0) > 0)) {
      streakCount = 0;
    }
  }
  return {
    streakCount,
    lastPlayDay: last,
    todayKey,
    playedToday: last === todayKey,
    freezeAvailable: row?.freeze_available ?? 0,
    daysToNextFreeze: Math.max(0, 7 - (row?.days_since_freeze ?? 0)),
  };
}

export async function recordPlayDay(
  userId: number,
  source: "trade" | "daily_call",
): Promise<PlayStreakView> {
  const todayKey = dayKeyInZone(new Date());
  const existing = await sql<{ day_key: string }>(
    "select day_key from play_days where user_id = $1 and day_key = $2",
    [userId, todayKey],
  );
  if (existing[0]) return readPlayStreak(userId);

  await sql(
    `insert into play_days (user_id, day_key, source)
     values ($1, $2, $3)
     on conflict do nothing`,
    [userId, todayKey, source],
  );

  const current = await sql<{
    streak_count: number;
    last_play_day: string | null;
    freeze_available: number;
    days_since_freeze: number;
  }>(
    "select streak_count, last_play_day, freeze_available, days_since_freeze from play_streaks where user_id = $1",
    [userId],
  );
  const row = current[0];
  const last = row?.last_play_day ?? null;
  let streak = 1;
  let freeze = row?.freeze_available ?? 0;
  if (last === previousDayKey(todayKey)) {
    streak = (row?.streak_count ?? 0) + 1;
  } else if (
    last === previousDayKey(previousDayKey(todayKey)) &&
    freeze > 0
  ) {
    streak = (row?.streak_count ?? 0) + 1;
    freeze -= 1;
  }
  let daysSinceFreeze = (row?.days_since_freeze ?? 0) + 1;
  if (daysSinceFreeze >= 7) {
    freeze = Math.max(freeze, 1);
    daysSinceFreeze = 0;
  }

  await sql(
    `insert into play_streaks (
       user_id, streak_count, last_play_day, freeze_available, days_since_freeze, updated_at
     ) values ($1, $2, $3, $4, $5, now())
     on conflict (user_id) do update set
       streak_count = excluded.streak_count,
       last_play_day = excluded.last_play_day,
       freeze_available = excluded.freeze_available,
       days_since_freeze = excluded.days_since_freeze,
       updated_at = now()`,
    [userId, streak, todayKey, freeze, daysSinceFreeze],
  );
  return readPlayStreak(userId);
}

export async function playStreakCount(userId: number): Promise<number> {
  const view = await readPlayStreak(userId);
  return asNumber(view.streakCount);
}

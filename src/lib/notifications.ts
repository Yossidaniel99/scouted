import { asNumber, sql } from "./db";
import { dayKeyInZone } from "./day-key";
import { seasonLabel } from "./season-calendar";
import { sendPushToUser } from "./web-push";

export type NotificationKind =
  | "price_move"
  | "match_event"
  | "season_result"
  | "streak_reminder"
  | "daily_call_result"
  | "achievement_unlock";

export type NotificationView = {
  id: number;
  kind: NotificationKind;
  title: string;
  body: string;
  href: string | null;
  readAt: string | null;
  createdAt: string;
};

function iso(value: string | Date): string {
  return value instanceof Date ? value.toISOString() : String(value);
}

export async function unreadNotificationCount(userId: number): Promise<number> {
  const rows = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from notifications where user_id = $1 and read_at is null",
    [userId],
  );
  return asNumber(rows[0]?.cnt ?? 0);
}

export async function listNotifications(userId: number, limit = 40): Promise<NotificationView[]> {
  const rows = await sql<{
    id: string | number;
    kind: NotificationKind;
    title: string;
    body: string;
    href: string | null;
    read_at: string | Date | null;
    created_at: string | Date;
  }>(
    `select id, kind, title, body, href, read_at, created_at
     from notifications
     where user_id = $1
     order by created_at desc
     limit $2`,
    [userId, limit],
  );
  return rows.map((row) => ({
    id: asNumber(row.id),
    kind: row.kind,
    title: row.title,
    body: row.body,
    href: row.href,
    readAt: row.read_at ? iso(row.read_at) : null,
    createdAt: iso(row.created_at),
  }));
}

export async function markNotificationsRead(userId: number, ids?: number[]): Promise<void> {
  if (ids && ids.length > 0) {
    await sql(
      `update notifications set read_at = now()
       where user_id = $1 and id = any($2::bigint[]) and read_at is null`,
      [userId, ids],
    );
    return;
  }
  await sql(
    "update notifications set read_at = now() where user_id = $1 and read_at is null",
    [userId],
  );
}

export async function insertNotification(input: {
  userId: number;
  kind: NotificationKind;
  title: string;
  body: string;
  href?: string | null;
  dedupeKey: string;
}): Promise<boolean> {
  const rows = await sql<{ id: string | number }>(
    `insert into notifications (user_id, kind, title, body, href, dedupe_key)
     values ($1, $2, $3, $4, $5, $6)
     on conflict (user_id, dedupe_key) do nothing
     returning id`,
    [input.userId, input.kind, input.title, input.body, input.href ?? null, input.dedupeKey],
  );
  if (!rows[0]) return false;
  await sendPushToUser(input.userId, {
    title: input.title,
    body: input.body,
    href: input.href ?? "/notifications",
  }).catch(() => undefined);
  return true;
}

export async function recordPeak(userId: number, totalValue: number): Promise<boolean> {
  const rows = await sql<{ peak_value: string | number }>(
    "select peak_value from user_peaks where user_id = $1",
    [userId],
  );
  const previous = rows[0] ? asNumber(rows[0].peak_value) : null;
  if (previous != null && totalValue <= previous + 1e-9) return false;
  await sql(
    `insert into user_peaks (user_id, peak_value, updated_at)
     values ($1, $2, now())
     on conflict (user_id) do update set peak_value = excluded.peak_value, updated_at = now()`,
    [userId, totalValue],
  );
  return previous != null && totalValue > previous;
}

export async function runEngagementMaintenance(): Promise<void> {
  const dayKey = dayKeyInZone(new Date());
  await notifyPriceMoves(dayKey);
  await notifyMatchEvents();
  await notifySeasonResults();
  await notifyStreakReminders(dayKey);
}

async function notifyPriceMoves(dayKey: string): Promise<void> {
  const rows = await sql<{
    user_id: string | number;
    player_id: string;
    short_name: string;
    change_pct: string | number;
  }>(
    `select h.user_id, p.id as player_id, p.short_name, p.change_pct
     from holdings h
     join users u on u.id = h.user_id
     join players p on p.id = h.player_id
     where u.is_bot = false and u.deleted_at is null
       and abs(p.change_pct) >= 3`,
  );
  for (const row of rows) {
    const pct = asNumber(row.change_pct);
    const direction = pct > 0 ? "up" : "down";
    await insertNotification({
      userId: asNumber(row.user_id),
      kind: "price_move",
      title: `${row.short_name} is ${direction} ${Math.abs(pct).toFixed(1)}%`,
      body: `A football player you hold moved ${pct > 0 ? "+" : ""}${pct.toFixed(2)}% today.`,
      href: `/player/${row.player_id}`,
      dedupeKey: `price:${row.player_id}:${dayKey}`,
    });
  }
}

async function notifyMatchEvents(): Promise<void> {
  const cursor = await sql<{ value: string }>(
    "select value from competition_meta where key = 'match_notify_after'",
  );
  const fallback = new Date();
  fallback.setUTCDate(fallback.getUTCDate() - 2);
  const after = cursor[0]?.value ?? fallback.toISOString().slice(0, 10);
  const rows = await sql<{
    user_id: string | number;
    player_id: string;
    short_name: string;
    api_fixture_id: number;
    goals: number;
    assists: number;
    rating: string | number | null;
    fixture_label: string;
    match_date: string | Date;
  }>(
    `select h.user_id, p.id as player_id, p.short_name, s.api_fixture_id, s.goals, s.assists, s.rating,
            s.fixture_label, s.match_date
     from player_match_stats s
     join players p on p.id = s.player_id
     join holdings h on h.player_id = p.id
     join users u on u.id = h.user_id
     where u.is_bot = false and u.deleted_at is null
       and s.played = true
       and s.match_date >= $1::date
       and (s.goals > 0 or s.assists > 0)`,
    [after],
  );
  let maxDate = after;
  for (const row of rows) {
    const date = String(row.match_date).slice(0, 10);
    if (date > maxDate) maxDate = date;
    const bits: string[] = [];
    if (row.goals > 0) bits.push(`${row.goals} goal${row.goals === 1 ? "" : "s"}`);
    if (row.assists > 0) bits.push(`${row.assists} assist${row.assists === 1 ? "" : "s"}`);
    if (row.rating != null) bits.push(`rating ${asNumber(row.rating).toFixed(1)}`);
    if (bits.length === 0) continue;
    await insertNotification({
      userId: asNumber(row.user_id),
      kind: "match_event",
      title: `${row.short_name}: ${bits.join(", ")}`,
      body: `${row.fixture_label} · stored match data, not a projection.`,
      href: `/player/${row.player_id}`,
      dedupeKey: `match:${row.api_fixture_id}:${row.player_id}`,
    });
  }
  if (maxDate !== after) {
    await sql(
      `insert into competition_meta (key, value, updated_at)
       values ('match_notify_after', $1, now())
       on conflict (key) do update set value = excluded.value, updated_at = now()`,
      [maxDate],
    );
  }
}

async function notifySeasonResults(): Promise<void> {
  const rows = await sql<{
    user_id: string | number;
    season_id: string | number;
    kind: "weekly" | "monthly";
    period_key: string;
    starts_at: string | Date;
    final_rank: number | null;
  }>(
    `select e.user_id, s.id as season_id, s.kind, s.period_key, s.starts_at, e.final_rank
     from seasons s
     join season_entries e on e.season_id = s.id
     join users u on u.id = e.user_id
     where s.status = 'closed' and u.is_bot = false and u.deleted_at is null`,
  );
  for (const row of rows) {
    const rank = row.final_rank;
    const label = seasonLabel(row.kind, row.starts_at);
    await insertNotification({
      userId: asNumber(row.user_id),
      kind: "season_result",
      title: `${row.kind === "weekly" ? "Weekly" : "Monthly"} season closed`,
      body: rank ? `You finished #${rank} in ${label}.` : `Results for ${label} are in.`,
      href: `/seasons/${row.season_id}`,
      dedupeKey: `season:${row.season_id}`,
    });
  }
}

async function notifyStreakReminders(dayKey: string): Promise<void> {
  const rows = await sql<{ id: string | number }>(
    `select u.id
     from users u
     left join play_streaks s on s.user_id = u.id
     where u.is_bot = false and u.is_house = false and u.deleted_at is null
       and coalesce(s.streak_count, 0) > 0
       and (s.last_play_day is distinct from $1)`,
    [dayKey],
  );
  for (const row of rows) {
    await insertNotification({
      userId: asNumber(row.id),
      kind: "streak_reminder",
      title: "Play streak is waiting",
      body: "Submit Daily Calls or make a trade to keep your play streak. A free freeze covers one missed day after each 7-day run.",
      href: "/calls",
      dedupeKey: `streak:${dayKey}`,
    });
  }
}

import { asNumber, sql, withTransaction } from "./db";
import { visibleLeagues } from "./club-meta";
import { extraLeaguesEnabled } from "./extra-leagues-flag";
import { previousDayKey } from "./day-key";
import {
  callLockAt,
  callWindowAt,
  isCallWindowOpen,
  type CallWindow,
} from "./daily-calls-schedule";
import {
  callScore,
  isCorrectRise,
  pickPoints,
  rarityMultiplier,
} from "./daily-calls-score";
import { insertNotification } from "./notifications";
import { playStreakCount } from "./play-streak";

async function playStreakForCalls(userId: number): Promise<number> {
  return playStreakCount(userId).catch(() => 0);
}

export class DailyCallError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export type CallPlayerView = {
  id: string;
  shortName: string;
  club: string;
  position: string;
  price: number;
  changePct: number;
  pickShare?: number | null;
  humanCallers?: number;
};

export type CallPickView = CallPlayerView & {
  changePctResolved: number | null;
  correct: boolean | null;
  callerCount: number | null;
  rarityMult: number | null;
  points: number | null;
};

export type DailyCallView = {
  dayKey: string;
  playerIds: string[];
  submittedAt: string;
  score: number | null;
  picks: CallPickView[];
};

export type CallTotalsView = {
  totalScore: number;
  daysPlayed: number;
  currentStreak: number;
  bestStreak: number;
  lastCallDay: string | null;
};

export type CallBoardRow = {
  rank: number;
  userId: number;
  nickname: string;
  displayName: string;
  score: number;
  daysPlayed: number;
  streak: number;
};

export type DailyCallsState = {
  window: {
    callDay: string;
    resolveDay: string;
    status: CallWindow["status"] | "resolved";
    opensAt: string;
    locksAt: string;
    resolvesAfter: string;
    humanCallers: number;
  };
  mine: DailyCallView | null;
  previous: DailyCallView | null;
  totals: CallTotalsView;
  playStreak: number;
  board: CallBoardRow[];
  boardDay: string | null;
};

const HUMAN_SQL = "u.is_bot = false and u.is_house = false and u.deleted_at is null";

function iso(value: Date): string {
  return value.toISOString();
}

function visibleLeagueIds(): number[] {
  return visibleLeagues(extraLeaguesEnabled()).map((league) => league.id);
}

async function assertHuman(userId: number): Promise<void> {
  const rows = await sql<{ is_bot: boolean; is_house: boolean; deleted_at: string | Date | null }>(
    "select is_bot, is_house, deleted_at from users where id = $1",
    [userId],
  );
  const row = rows[0];
  if (!row || row.is_bot || row.is_house || row.deleted_at) {
    throw new DailyCallError("Daily Calls are for human traders", 403);
  }
}

async function loadPlayers(ids: string[]): Promise<Map<string, CallPlayerView>> {
  const out = new Map<string, CallPlayerView>();
  if (ids.length === 0) return out;
  const rows = await sql<{
    id: string;
    short_name: string;
    club: string;
    position: string;
    current_price: string | number;
    change_pct: string | number;
  }>(
    `select id, short_name, club, position, current_price, change_pct
     from players
     where id = any($1::text[])`,
    [ids],
  );
  for (const row of rows) {
    out.set(row.id, {
      id: row.id,
      shortName: row.short_name,
      club: row.club,
      position: row.position,
      price: asNumber(row.current_price),
      changePct: asNumber(row.change_pct),
    });
  }
  return out;
}

async function readCall(userId: number, dayKey: string): Promise<DailyCallView | null> {
  const calls = await sql<{
    player_ids: string[];
    submitted_at: string | Date;
    score: number | null;
  }>(
    "select player_ids, submitted_at, score from daily_calls where user_id = $1 and day_key = $2",
    [userId, dayKey],
  );
  const call = calls[0];
  if (!call) return null;
  const picks = await sql<{
    player_id: string;
    change_pct: string | number | null;
    correct: boolean | null;
    caller_count: number | null;
    rarity_mult: string | number | null;
    points: number | null;
  }>(
    `select player_id, change_pct, correct, caller_count, rarity_mult, points
     from daily_call_picks
     where user_id = $1 and day_key = $2`,
    [userId, dayKey],
  );
  const players = await loadPlayers(call.player_ids);
  const byId = new Map(picks.map((row) => [row.player_id, row]));
  return {
    dayKey,
    playerIds: call.player_ids,
    submittedAt: call.submitted_at instanceof Date ? call.submitted_at.toISOString() : String(call.submitted_at),
    score: call.score,
    picks: call.player_ids.flatMap((id) => {
      const player = players.get(id);
      if (!player) return [];
      const scored = byId.get(id);
      return [
        {
          ...player,
          changePctResolved: scored?.change_pct == null ? null : asNumber(scored.change_pct),
          correct: scored?.correct ?? null,
          callerCount: scored?.caller_count ?? null,
          rarityMult: scored?.rarity_mult == null ? null : asNumber(scored.rarity_mult),
          points: scored?.points ?? null,
        },
      ];
    }),
  };
}

async function readTotals(userId: number, todayCallDay: string): Promise<CallTotalsView> {
  const rows = await sql<{
    total_score: number;
    days_played: number;
    current_streak: number;
    best_streak: number;
    last_call_day: string | null;
  }>(
    `select total_score, days_played, current_streak, best_streak, last_call_day
     from daily_call_totals where user_id = $1`,
    [userId],
  );
  const row = rows[0];
  if (!row) {
    return { totalScore: 0, daysPlayed: 0, currentStreak: 0, bestStreak: 0, lastCallDay: null };
  }
  let currentStreak = row.current_streak;
  const last = row.last_call_day;
  if (last && last !== todayCallDay && last !== previousDayKey(todayCallDay)) {
    currentStreak = 0;
  }
  return {
    totalScore: row.total_score,
    daysPlayed: row.days_played,
    currentStreak,
    bestStreak: row.best_streak,
    lastCallDay: last,
  };
}

export async function searchCallPlayers(query: string): Promise<CallPlayerView[]> {
  const q = query
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .slice(0, 40);
  const leagues = visibleLeagueIds();
  const rows = q
    ? await sql<{
        id: string;
        short_name: string;
        club: string;
        position: string;
        current_price: string | number;
        change_pct: string | number;
      }>(
        `select id, short_name, club, position, current_price, change_pct
         from players
         where active = true
           and price_valued = true
           and rebase_pending = false
           and merged_into is null
           and league_id = any($1::int[])
           and search_text like $2
         order by current_price desc, name asc
         limit 12`,
        [leagues, `%${q}%`],
      )
    : await sql<{
        id: string;
        short_name: string;
        club: string;
        position: string;
        current_price: string | number;
        change_pct: string | number;
      }>(
        `select id, short_name, club, position, current_price, change_pct
         from players
         where active = true
           and price_valued = true
           and rebase_pending = false
           and merged_into is null
           and league_id = any($1::int[])
         order by abs(change_pct) desc, current_price desc, name asc
         limit 12`,
        [leagues],
      );
  const window = callWindowAt(new Date());
  const callers = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from daily_calls where day_key = $1",
    [window.callDay],
  ).catch(() => [{ cnt: 0 }]);
  const humanCallers = asNumber(callers[0]?.cnt ?? 0);
  const counts = rows.length
    ? await sql<{ player_id: string; cnt: string | number }>(
        `select player_id, count(*) as cnt
         from daily_call_picks
         where day_key = $1 and player_id = any($2::text[])
         group by player_id`,
        [window.callDay, rows.map((row) => row.id)],
      ).catch(() => [])
    : [];
  const byId = new Map(counts.map((row) => [row.player_id, asNumber(row.cnt)]));
  return rows.map((row) => ({
    id: row.id,
    shortName: row.short_name,
    club: row.club,
    position: row.position,
    price: asNumber(row.current_price),
    changePct: asNumber(row.change_pct),
    humanCallers,
    pickShare: humanCallers > 0 ? (byId.get(row.id) ?? 0) / humanCallers : null,
  }));
}

async function validatePicks(playerIds: string[]): Promise<string[]> {
  const unique = [...new Set(playerIds.map((id) => id.trim()).filter(Boolean))];
  if (unique.length !== 3) {
    throw new DailyCallError("Pick three different football players");
  }
  const leagues = visibleLeagueIds();
  const rows = await sql<{ id: string }>(
    `select id from players
     where id = any($1::text[])
       and active = true
       and price_valued = true
       and rebase_pending = false
       and merged_into is null
       and league_id = any($2::int[])`,
    [unique, leagues],
  );
  if (rows.length !== 3) {
    throw new DailyCallError("Each pick must be a priced football player on the market");
  }
  return unique;
}

export async function submitDailyCall(
  userId: number,
  playerIds: string[],
  now = new Date(),
): Promise<DailyCallView> {
  await assertHuman(userId);
  const window = callWindowAt(now);
  if (window.status !== "open" || !isCallWindowOpen(window.callDay, now)) {
    throw new DailyCallError("Today's calls are locked until the next window opens", 409);
  }
  const ids = await validatePicks(playerIds);
  await withTransaction(async (tx) => {
    await tx.query(
      `insert into daily_call_rounds (day_key, resolve_day)
       values ($1, $2)
       on conflict (day_key) do nothing`,
      [window.callDay, window.resolveDay],
    );
    const locked = await tx.query<{ locked_at: string | Date | null; resolved_at: string | Date | null }>(
      "select locked_at, resolved_at from daily_call_rounds where day_key = $1 for update",
      [window.callDay],
    );
    if (locked.rows[0]?.locked_at || locked.rows[0]?.resolved_at) {
      throw new DailyCallError("Today's calls are locked until the next window opens", 409);
    }
    const existing = await tx.query<{ day_key: string }>(
      "select day_key from daily_calls where user_id = $1 and day_key = $2",
      [userId, window.callDay],
    );
    await tx.query(
      `insert into daily_calls (user_id, day_key, player_ids, submitted_at, score)
       values ($1, $2, $3::text[], now(), null)
       on conflict (user_id, day_key) do update set
         player_ids = excluded.player_ids,
         submitted_at = now(),
         score = null`,
      [userId, window.callDay, ids],
    );
    await tx.query("delete from daily_call_picks where user_id = $1 and day_key = $2", [
      userId,
      window.callDay,
    ]);
    for (const playerId of ids) {
      await tx.query(
        `insert into daily_call_picks (day_key, user_id, player_id)
         values ($1, $2, $3)`,
        [window.callDay, userId, playerId],
      );
    }
    if (!existing.rows[0]) {
      const totals = await tx.query<{
        current_streak: number;
        best_streak: number;
        last_call_day: string | null;
        days_played: number;
      }>(
        `select current_streak, best_streak, last_call_day, days_played
         from daily_call_totals where user_id = $1 for update`,
        [userId],
      );
      const last = totals.rows[0]?.last_call_day ?? null;
      const continued = last === previousDayKey(window.callDay);
      const currentStreak = continued ? (totals.rows[0]?.current_streak ?? 0) + 1 : 1;
      const bestStreak = Math.max(totals.rows[0]?.best_streak ?? 0, currentStreak);
      const daysPlayed = (totals.rows[0]?.days_played ?? 0) + 1;
      await tx.query(
        `insert into daily_call_totals (
           user_id, total_score, days_played, current_streak, best_streak, last_call_day, updated_at
         ) values ($1, 0, $2, $3, $4, $5, now())
         on conflict (user_id) do update set
           days_played = excluded.days_played,
           current_streak = excluded.current_streak,
           best_streak = excluded.best_streak,
           last_call_day = excluded.last_call_day,
           updated_at = now()`,
        [userId, daysPlayed, currentStreak, bestStreak, window.callDay],
      );
    }
  });
  const saved = await readCall(userId, window.callDay);
  if (!saved) throw new DailyCallError("Could not save today's calls", 500);
  return saved;
}

async function pricesReady(resolveDay: string): Promise<boolean> {
  const rows = await sql<{ ok: number }>(
    "select 1 as ok from price_history where price_date = $1::date limit 1",
    [resolveDay],
  );
  return Boolean(rows[0]);
}

export async function lockDueCallRounds(now = new Date()): Promise<number> {
  const open = await sql<{ day_key: string }>(
    "select day_key from daily_call_rounds where locked_at is null order by day_key asc limit 14",
  );
  let locked = 0;
  for (const row of open) {
    if (now.getTime() < callLockAt(row.day_key).getTime()) continue;
    await sql(
      `update daily_call_rounds
       set locked_at = coalesce(locked_at, $2)
       where day_key = $1 and locked_at is null`,
      [row.day_key, callLockAt(row.day_key).toISOString()],
    );
    locked += 1;
  }
  return locked;
}

export async function resolveCallRound(dayKey: string, now = new Date()): Promise<boolean> {
  const rounds = await sql<{
    day_key: string;
    resolve_day: string;
    locked_at: string | Date | null;
    resolved_at: string | Date | null;
  }>(
    "select day_key, resolve_day, locked_at, resolved_at from daily_call_rounds where day_key = $1",
    [dayKey],
  );
  const round = rounds[0];
  if (!round || round.resolved_at) return false;
  if (now.getTime() < callLockAt(dayKey).getTime()) return false;
  if (!(await pricesReady(round.resolve_day))) return false;

  await sql(
    `update daily_call_rounds
     set locked_at = coalesce(locked_at, $2)
     where day_key = $1`,
    [dayKey, now.toISOString()],
  );

  const callerRows = await sql<{ cnt: string | number }>(
    `select count(*) as cnt
     from daily_calls c
     join users u on u.id = c.user_id
     where c.day_key = $1 and ${HUMAN_SQL}`,
    [dayKey],
  );
  const humanCallers = asNumber(callerRows[0]?.cnt ?? 0);

  const countRows = await sql<{ player_id: string; cnt: string | number }>(
    `select p.player_id, count(*) as cnt
     from daily_call_picks p
     join users u on u.id = p.user_id
     where p.day_key = $1 and ${HUMAN_SQL}
     group by p.player_id`,
    [dayKey],
  );
  const counts = new Map(countRows.map((row) => [row.player_id, asNumber(row.cnt)]));

  const pickRows = await sql<{
    user_id: string | number;
    player_id: string;
  }>(
    `select p.user_id, p.player_id
     from daily_call_picks p
     join users u on u.id = p.user_id
     where p.day_key = $1 and ${HUMAN_SQL}`,
    [dayKey],
  );

  const playerIds = [...new Set(pickRows.map((row) => row.player_id))];
  const history = playerIds.length
    ? await sql<{ player_id: string; change_pct: string | number }>(
        `select player_id, change_pct
         from price_history
         where price_date = $1::date and player_id = any($2::text[])`,
        [round.resolve_day, playerIds],
      )
    : [];
  const changeByPlayer = new Map(history.map((row) => [row.player_id, asNumber(row.change_pct)]));

  const scores = new Map<number, number[]>();
  for (const pick of pickRows) {
    const userId = asNumber(pick.user_id);
    const changePct = changeByPlayer.has(pick.player_id) ? changeByPlayer.get(pick.player_id)! : null;
    const correct = isCorrectRise(changePct);
    const callerCount = counts.get(pick.player_id) ?? 0;
    const rarity = rarityMultiplier(callerCount, humanCallers);
    const points = pickPoints(correct, rarity);
    await sql(
      `update daily_call_picks
       set change_pct = $4, correct = $5, caller_count = $6, rarity_mult = $7, points = $8
       where day_key = $1 and user_id = $2 and player_id = $3`,
      [dayKey, userId, pick.player_id, changePct, correct, callerCount, rarity, points],
    );
    const list = scores.get(userId) ?? [];
    list.push(points);
    scores.set(userId, list);
  }

  for (const [userId, points] of scores) {
    const score = callScore(points);
    await sql("update daily_calls set score = $3 where user_id = $1 and day_key = $2", [
      userId,
      dayKey,
      score,
    ]);
    await sql(
      `update daily_call_totals
       set total_score = total_score + $2, updated_at = now()
       where user_id = $1`,
      [userId, score],
    );
    await insertNotification({
      userId,
      kind: "daily_call_result",
      title: `Daily Calls scored ${score}`,
      body: `Your three rise calls for ${dayKey} are in. Rare correct picks scored more.`,
      href: "/calls",
      dedupeKey: `calls:${dayKey}`,
    }).catch(() => undefined);
  }

  await sql(
    `update daily_call_rounds
     set resolved_at = $2, human_callers = $3
     where day_key = $1 and resolved_at is null`,
    [dayKey, now.toISOString(), humanCallers],
  );
  return true;
}

export async function runDailyCallsMaintenance(now = new Date()): Promise<void> {
  await lockDueCallRounds(now);
  const pending = await sql<{ day_key: string }>(
    `select day_key from daily_call_rounds
     where resolved_at is null
     order by day_key asc
     limit 14`,
  );
  for (const row of pending) {
    await resolveCallRound(row.day_key, now);
  }
}

async function readBoard(dayKey: string | null): Promise<CallBoardRow[]> {
  if (dayKey) {
    const rows = await sql<{
      user_id: string | number;
      nickname: string;
      display_name: string;
      score: number;
      days_played: number | null;
      current_streak: number | null;
    }>(
      `select c.user_id, u.nickname, u.display_name, c.score,
              t.days_played, t.current_streak
       from daily_calls c
       join users u on u.id = c.user_id
       left join daily_call_totals t on t.user_id = c.user_id
       where c.day_key = $1
         and c.score is not null
         and ${HUMAN_SQL}
       order by c.score desc, c.submitted_at asc
       limit 50`,
      [dayKey],
    );
    return rows.map((row, index) => ({
      rank: index + 1,
      userId: asNumber(row.user_id),
      nickname: row.nickname,
      displayName: row.display_name,
      score: row.score,
      daysPlayed: row.days_played ?? 0,
      streak: row.current_streak ?? 0,
    }));
  }
  const rows = await sql<{
    user_id: string | number;
    nickname: string;
    display_name: string;
    total_score: number;
    days_played: number;
    current_streak: number;
  }>(
    `select t.user_id, u.nickname, u.display_name, t.total_score, t.days_played, t.current_streak
     from daily_call_totals t
     join users u on u.id = t.user_id
     where ${HUMAN_SQL}
     order by t.total_score desc, t.days_played desc, u.created_at asc
     limit 50`,
  );
  return rows.map((row, index) => ({
    rank: index + 1,
    userId: asNumber(row.user_id),
    nickname: row.nickname,
    displayName: row.display_name,
    score: row.total_score,
    daysPlayed: row.days_played,
    streak: row.current_streak,
  }));
}

export async function readDailyCallsState(
  userId: number | null,
  now = new Date(),
): Promise<DailyCallsState> {
  await runDailyCallsMaintenance(now).catch(() => undefined);
  const window = callWindowAt(now);
  const round = await sql<{
    resolved_at: string | Date | null;
    human_callers: number;
    locked_at: string | Date | null;
  }>(
    "select resolved_at, human_callers, locked_at from daily_call_rounds where day_key = $1",
    [window.callDay],
  );
  const previousDay = previousDayKey(window.callDay);
  const previousRound = await sql<{ resolved_at: string | Date | null; human_callers: number }>(
    "select resolved_at, human_callers from daily_call_rounds where day_key = $1",
    [previousDay],
  );
  const liveCallers = await sql<{ cnt: string | number }>(
    `select count(*) as cnt
     from daily_calls c
     join users u on u.id = c.user_id
     where c.day_key = $1 and ${HUMAN_SQL}`,
    [window.callDay],
  );
  const humanCallers = round[0]?.resolved_at
    ? round[0].human_callers
    : asNumber(liveCallers[0]?.cnt ?? 0);

  const boardDay = previousRound[0]?.resolved_at
    ? previousDay
    : round[0]?.resolved_at
      ? window.callDay
      : null;

  const status: DailyCallsState["window"]["status"] = round[0]?.resolved_at
    ? "resolved"
    : window.status;

  return {
    window: {
      callDay: window.callDay,
      resolveDay: window.resolveDay,
      status,
      opensAt: iso(window.opensAt),
      locksAt: iso(window.locksAt),
      resolvesAfter: iso(window.resolvesAfter),
      humanCallers,
    },
    mine: userId ? await readCall(userId, window.callDay) : null,
    previous: userId ? await readCall(userId, previousDay) : null,
    totals: userId
      ? await readTotals(userId, window.callDay)
      : { totalScore: 0, daysPlayed: 0, currentStreak: 0, bestStreak: 0, lastCallDay: null },
    playStreak: userId ? await playStreakForCalls(userId) : 0,
    board: await readBoard(boardDay),
    boardDay,
  };
}

export async function readCallsBanner(now = new Date()): Promise<{
  callDay: string;
  status: DailyCallsState["window"]["status"];
  locksAt: string;
  resolvesAfter: string;
  humanCallers: number;
}> {
  const state = await readDailyCallsState(null, now);
  return {
    callDay: state.window.callDay,
    status: state.window.status,
    locksAt: state.window.locksAt,
    resolvesAfter: state.window.resolvesAfter,
    humanCallers: state.window.humanCallers,
  };
}

import { asNumber, sql } from "./db";
import { previousDayKey } from "./day-key";
import { callWindowAt } from "./daily-calls-schedule";
import { runDailyCallsMaintenance } from "./daily-calls";

const HUMAN_SQL = "u.is_bot = false and u.is_house = false and u.deleted_at is null";

export type BestCallCaller = {
  nickname: string;
  displayName: string;
};

export type BestCallPick = {
  playerId: string;
  shortName: string;
  club: string;
  changePct: number;
  callerCount: number;
  rarityMult: number;
  callers: BestCallCaller[];
};

export type YesterdayBestCall = {
  callDay: string;
  resolveDay: string;
  status: "ready" | "waiting" | "empty";
  humanCallers: number;
  best: BestCallPick | null;
  top: BestCallPick[];
};

export function revealCallDay(now = new Date()): string {
  return previousDayKey(callWindowAt(now).callDay);
}

async function callersFor(dayKey: string, playerId: string): Promise<BestCallCaller[]> {
  const rows = await sql<{ nickname: string; display_name: string }>(
    `select u.nickname, u.display_name
     from daily_call_picks p
     join users u on u.id = p.user_id
     where p.day_key = $1 and p.player_id = $2 and ${HUMAN_SQL}
     order by u.created_at asc
     limit 8`,
    [dayKey, playerId],
  );
  return rows.map((row) => ({ nickname: row.nickname, displayName: row.display_name }));
}

export async function readYesterdayBestCall(now = new Date()): Promise<YesterdayBestCall> {
  await runDailyCallsMaintenance(now).catch(() => undefined);
  const callDay = revealCallDay(now);
  const rounds = await sql<{
    resolve_day: string;
    resolved_at: string | Date | null;
    human_callers: number;
  }>(
    "select resolve_day, resolved_at, human_callers from daily_call_rounds where day_key = $1",
    [callDay],
  );
  const round = rounds[0];
  if (!round) {
    return {
      callDay,
      resolveDay: callWindowAt(now).callDay,
      status: "empty",
      humanCallers: 0,
      best: null,
      top: [],
    };
  }
  if (!round.resolved_at) {
    return {
      callDay,
      resolveDay: round.resolve_day,
      status: "waiting",
      humanCallers: round.human_callers,
      best: null,
      top: [],
    };
  }
  if (round.human_callers <= 0) {
    return {
      callDay,
      resolveDay: round.resolve_day,
      status: "empty",
      humanCallers: 0,
      best: null,
      top: [],
    };
  }

  const rows = await sql<{
    player_id: string;
    short_name: string;
    club: string;
    change_pct: string | number | null;
    caller_count: number | null;
    rarity_mult: string | number | null;
  }>(
    `select p.player_id, pl.short_name, pl.club, p.change_pct, p.caller_count, p.rarity_mult
     from daily_call_picks p
     join users u on u.id = p.user_id
     join players pl on pl.id = p.player_id
     where p.day_key = $1
       and p.correct = true
       and ${HUMAN_SQL}
     order by p.rarity_mult desc nulls last, p.change_pct desc nulls last, p.player_id asc`,
    [callDay],
  );

  const seen = new Set<string>();
  const unique: typeof rows = [];
  for (const row of rows) {
    if (seen.has(row.player_id)) continue;
    seen.add(row.player_id);
    unique.push(row);
    if (unique.length >= 3) break;
  }

  const top: BestCallPick[] = [];
  for (const row of unique) {
    top.push({
      playerId: row.player_id,
      shortName: row.short_name,
      club: row.club,
      changePct: asNumber(row.change_pct ?? 0),
      callerCount: row.caller_count ?? 0,
      rarityMult: asNumber(row.rarity_mult ?? 1),
      callers: await callersFor(callDay, row.player_id),
    });
  }

  if (top.length === 0) {
    return {
      callDay,
      resolveDay: round.resolve_day,
      status: "empty",
      humanCallers: round.human_callers,
      best: null,
      top: [],
    };
  }

  return {
    callDay,
    resolveDay: round.resolve_day,
    status: "ready",
    humanCallers: round.human_callers,
    best: top[0] ?? null,
    top,
  };
}

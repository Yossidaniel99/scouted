import { randomBytes } from "node:crypto";
import { asNumber, sql } from "./db";
import { bonusNetFor } from "./cash-ledger";
import { refreshPortfolioValues } from "./portfolio";
import { weeklyWindow } from "./season-calendar";
import { siteUrl } from "./legal";
import { duelReturnPct, duelWinner } from "./duels-result";
import { insertNotification } from "./notifications";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";

export class DuelError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export type DuelSideView = {
  userId: number;
  nickname: string;
  displayName: string;
  returnPct: number | null;
  startValue: number | null;
  liveValue: number | null;
};

export type DuelView = {
  id: number;
  joinCode: string;
  shareLink: string;
  weekKey: string;
  startsAt: string;
  endsAt: string;
  status: "open" | "live" | "closed";
  creator: DuelSideView;
  opponent: DuelSideView | null;
  winnerUserId: number | null;
  winnerName: string | null;
};

function makeCode(): string {
  const bytes = randomBytes(4);
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join("");
}

export function duelShareLink(code: string): string {
  return `${siteUrl()}/duels/join/${encodeURIComponent(code)}`;
}

async function assertHuman(userId: number): Promise<void> {
  const rows = await sql<{ is_bot: boolean; is_house: boolean; deleted_at: string | Date | null }>(
    "select is_bot, is_house, deleted_at from users where id = $1",
    [userId],
  );
  const row = rows[0];
  if (!row || row.is_bot || row.is_house || row.deleted_at) {
    throw new DuelError("Duels are for human traders", 403);
  }
}

async function snapshot(userId: number): Promise<{ value: number; bonus: number }> {
  await refreshPortfolioValues(userId);
  const rows = await sql<{ cash: string | number; portfolio_value: string | number | null }>(
    "select cash, portfolio_value from users where id = $1",
    [userId],
  );
  return {
    value: asNumber(rows[0]?.portfolio_value ?? rows[0]?.cash ?? 0),
    bonus: await bonusNetFor(userId),
  };
}

async function activeDuelId(userId: number, weekKey: string): Promise<number | null> {
  const rows = await sql<{ id: string | number }>(
    `select id from duels
     where week_key = $1
       and status in ('open', 'live')
       and (creator_user_id = $2 or opponent_user_id = $2)
     limit 1`,
    [weekKey, userId],
  );
  return rows[0] ? asNumber(rows[0].id) : null;
}

export async function createDuel(userId: number, now = new Date()): Promise<DuelView> {
  await assertHuman(userId);
  const week = weeklyWindow(now);
  if (await activeDuelId(userId, week.periodKey)) {
    throw new DuelError("You already have a duel this week", 409);
  }
  const start = await snapshot(userId);
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = makeCode();
    try {
      const rows = await sql<{ id: string | number }>(
        `insert into duels (
           join_code, creator_user_id, week_key, starts_at, ends_at,
           creator_start_value, creator_start_bonus, creator_live_value, status
         ) values ($1, $2, $3, $4, $5, $6, $7, $6, 'open')
         returning id`,
        [
          code,
          userId,
          week.periodKey,
          week.startsAt.toISOString(),
          week.endsAt.toISOString(),
          start.value,
          start.bonus,
        ],
      );
      return (await readDuel(asNumber(rows[0]!.id), userId))!;
    } catch (error) {
      if (error instanceof DuelError) throw error;
    }
  }
  throw new DuelError("Could not create a duel code", 500);
}

export async function joinDuel(userId: number, code: string, now = new Date()): Promise<DuelView> {
  await assertHuman(userId);
  const normalized = code.trim().toUpperCase();
  if (!/^[A-Z]{4}$/.test(normalized)) throw new DuelError("Use the 4-letter duel code");
  const rows = await sql<{
    id: string | number;
    creator_user_id: string | number;
    opponent_user_id: string | number | null;
    status: string;
    week_key: string;
    ends_at: string | Date;
  }>(
    `select id, creator_user_id, opponent_user_id, status, week_key, ends_at
     from duels where join_code = $1`,
    [normalized],
  );
  const duel = rows[0];
  if (!duel) throw new DuelError("That duel code is not valid", 404);
  if (duel.status === "closed" || new Date(duel.ends_at).getTime() <= now.getTime()) {
    throw new DuelError("That duel week has ended", 409);
  }
  if (asNumber(duel.creator_user_id) === userId) {
    throw new DuelError("You cannot join your own duel");
  }
  if (duel.opponent_user_id) throw new DuelError("That duel already has two traders", 409);
  if (await activeDuelId(userId, duel.week_key)) {
    throw new DuelError("You already have a duel this week", 409);
  }
  const start = await snapshot(userId);
  await sql(
    `update duels
     set opponent_user_id = $2,
         opponent_start_value = $3,
         opponent_start_bonus = $4,
         opponent_live_value = $3,
         status = 'live'
     where id = $1 and opponent_user_id is null and status = 'open'`,
    [asNumber(duel.id), userId, start.value, start.bonus],
  );
  return (await readDuel(asNumber(duel.id), userId))!;
}

async function liveSide(
  userId: number,
  startValue: number,
  startBonus: number,
): Promise<{ liveValue: number; returnPct: number }> {
  const live = await snapshot(userId);
  return {
    liveValue: live.value,
    returnPct: duelReturnPct({
      startValue,
      startBonusNet: startBonus,
      liveValue: live.value,
      liveBonusNet: live.bonus,
    }),
  };
}

export async function refreshLiveDuel(duelId: number): Promise<void> {
  const rows = await sql<{
    status: string;
    creator_user_id: string | number;
    opponent_user_id: string | number | null;
    creator_start_value: string | number;
    creator_start_bonus: string | number;
    opponent_start_value: string | number | null;
    opponent_start_bonus: string | number | null;
  }>(
    `select status, creator_user_id, opponent_user_id, creator_start_value, creator_start_bonus,
            opponent_start_value, opponent_start_bonus
     from duels where id = $1`,
    [duelId],
  );
  const duel = rows[0];
  if (!duel || duel.status === "closed") return;
  const creator = await liveSide(
    asNumber(duel.creator_user_id),
    asNumber(duel.creator_start_value),
    asNumber(duel.creator_start_bonus),
  );
  let opponentLive: number | null = null;
  let opponentReturn: number | null = null;
  if (duel.opponent_user_id && duel.opponent_start_value != null) {
    const opponent = await liveSide(
      asNumber(duel.opponent_user_id),
      asNumber(duel.opponent_start_value),
      asNumber(duel.opponent_start_bonus ?? 0),
    );
    opponentLive = opponent.liveValue;
    opponentReturn = opponent.returnPct;
  }
  await sql(
    `update duels
     set creator_live_value = $2,
         creator_return_pct = $3,
         opponent_live_value = $4,
         opponent_return_pct = $5
     where id = $1 and status <> 'closed'`,
    [duelId, creator.liveValue, creator.returnPct, opponentLive, opponentReturn],
  );
}

export async function closeDueDuels(now = new Date()): Promise<number> {
  const due = await sql<{ id: string | number }>(
    `select id from duels
     where status in ('open', 'live') and ends_at <= $1
     order by id asc
     limit 50`,
    [now.toISOString()],
  );
  let closed = 0;
  for (const row of due) {
    await closeDuel(asNumber(row.id), now);
    closed += 1;
  }
  return closed;
}

export async function closeDuel(duelId: number, now = new Date()): Promise<void> {
  await refreshLiveDuel(duelId);
  const rows = await sql<{
    status: string;
    creator_user_id: string | number;
    opponent_user_id: string | number | null;
    creator_return_pct: string | number | null;
    opponent_return_pct: string | number | null;
  }>(
    `select status, creator_user_id, opponent_user_id, creator_return_pct, opponent_return_pct
     from duels where id = $1`,
    [duelId],
  );
  const duel = rows[0];
  if (!duel || duel.status === "closed") return;
  const creatorId = asNumber(duel.creator_user_id);
  const opponentId = duel.opponent_user_id == null ? null : asNumber(duel.opponent_user_id);
  const winner =
    opponentId == null
      ? null
      : duelWinner(
          creatorId,
          opponentId,
          asNumber(duel.creator_return_pct ?? 0),
          asNumber(duel.opponent_return_pct ?? 0),
        );
  await sql(
    `update duels
     set status = 'closed', winner_user_id = $2, closed_at = $3
     where id = $1 and status <> 'closed'`,
    [duelId, winner, now.toISOString()],
  );
  const title = winner ? "Duel finished" : "Duel drawn";
  const body = winner
    ? "The weekly head-to-head is closed. Check the result."
    : "The weekly head-to-head ended level, or without an opponent.";
  await insertNotification({
    userId: creatorId,
    kind: "season_result",
    title,
    body,
    href: `/duels/${duelId}`,
    dedupeKey: `duel:${duelId}`,
  }).catch(() => undefined);
  if (opponentId) {
    await insertNotification({
      userId: opponentId,
      kind: "season_result",
      title,
      body,
      href: `/duels/${duelId}`,
      dedupeKey: `duel:${duelId}`,
    }).catch(() => undefined);
  }
  const { evaluateAchievements } = await import("./achievements");
  await evaluateAchievements(creatorId).catch(() => undefined);
  if (opponentId) await evaluateAchievements(opponentId).catch(() => undefined);
}

export async function readDuel(duelId: number, viewerId: number | null): Promise<DuelView | null> {
  await closeDueDuels().catch(() => undefined);
  const rows = await sql<{
    id: string | number;
    join_code: string;
    creator_user_id: string | number;
    opponent_user_id: string | number | null;
    week_key: string;
    starts_at: string | Date;
    ends_at: string | Date;
    status: "open" | "live" | "closed";
    creator_start_value: string | number;
    opponent_start_value: string | number | null;
    creator_live_value: string | number | null;
    opponent_live_value: string | number | null;
    creator_return_pct: string | number | null;
    opponent_return_pct: string | number | null;
    winner_user_id: string | number | null;
  }>("select * from duels where id = $1", [duelId]);
  const duel = rows[0];
  if (!duel) return null;
  const creatorId = asNumber(duel.creator_user_id);
  const opponentId = duel.opponent_user_id == null ? null : asNumber(duel.opponent_user_id);
  if (viewerId != null && viewerId !== creatorId && viewerId !== opponentId) return null;
  if (duel.status !== "closed") await refreshLiveDuel(duelId);
  const fresh = (
    await sql<typeof duel>("select * from duels where id = $1", [duelId])
  )[0]!;
  const people = await sql<{
    id: string | number;
    nickname: string;
    display_name: string;
  }>(
    "select id, nickname, display_name from users where id = any($1::bigint[])",
    [[creatorId, opponentId].filter((id): id is number => id != null)],
  );
  const byId = new Map(people.map((row) => [asNumber(row.id), row]));
  const creator = byId.get(creatorId);
  const opponent = opponentId ? byId.get(opponentId) : null;
  const winnerId = fresh.winner_user_id == null ? null : asNumber(fresh.winner_user_id);
  return {
    id: asNumber(fresh.id),
    joinCode: fresh.join_code,
    shareLink: duelShareLink(fresh.join_code),
    weekKey: fresh.week_key,
    startsAt: new Date(fresh.starts_at).toISOString(),
    endsAt: new Date(fresh.ends_at).toISOString(),
    status: fresh.status,
    creator: {
      userId: creatorId,
      nickname: creator?.nickname ?? "",
      displayName: creator?.display_name ?? "",
      returnPct: fresh.creator_return_pct == null ? null : asNumber(fresh.creator_return_pct),
      startValue: asNumber(fresh.creator_start_value),
      liveValue: fresh.creator_live_value == null ? null : asNumber(fresh.creator_live_value),
    },
    opponent: opponent
      ? {
          userId: opponentId!,
          nickname: opponent.nickname,
          displayName: opponent.display_name,
          returnPct: fresh.opponent_return_pct == null ? null : asNumber(fresh.opponent_return_pct),
          startValue: fresh.opponent_start_value == null ? null : asNumber(fresh.opponent_start_value),
          liveValue: fresh.opponent_live_value == null ? null : asNumber(fresh.opponent_live_value),
        }
      : null,
    winnerUserId: winnerId,
    winnerName: winnerId ? byId.get(winnerId)?.display_name ?? null : null,
  };
}

export async function readDuelByCode(code: string) {
  const rows = await sql<{
    id: string | number;
    join_code: string;
    status: string;
    creator_user_id: string | number;
  }>(
    "select id, join_code, status, creator_user_id from duels where join_code = $1",
    [code.trim().toUpperCase()],
  );
  return rows[0]
    ? {
        id: asNumber(rows[0].id),
        joinCode: rows[0].join_code,
        status: rows[0].status,
        creatorUserId: asNumber(rows[0].creator_user_id),
        shareLink: duelShareLink(rows[0].join_code),
      }
    : null;
}

export async function listDuels(userId: number): Promise<DuelView[]> {
  await closeDueDuels().catch(() => undefined);
  const rows = await sql<{ id: string | number }>(
    `select id from duels
     where creator_user_id = $1 or opponent_user_id = $1
     order by created_at desc
     limit 20`,
    [userId],
  );
  const out: DuelView[] = [];
  for (const row of rows) {
    const view = await readDuel(asNumber(row.id), userId);
    if (view) out.push(view);
  }
  return out;
}

export async function runDuelMaintenance(now = new Date()): Promise<void> {
  await closeDueDuels(now);
}

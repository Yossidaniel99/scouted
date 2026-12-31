import { randomBytes } from "node:crypto";
import { asNumber, sql } from "./db";
import { siteUrl } from "./legal";

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export class LeagueError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

function makeInviteCode(): string {
  const bytes = randomBytes(8);
  return Array.from(bytes, (byte) => CODE_ALPHABET[byte % CODE_ALPHABET.length]).join("");
}

export function inviteLink(code: string): string {
  return `${siteUrl()}/leagues/join/${encodeURIComponent(code)}`;
}

export async function createFriendLeague(userId: number, name: string) {
  const trimmed = name.trim();
  if (trimmed.length < 3 || trimmed.length > 32) {
    throw new LeagueError("League name must be 3–32 characters");
  }
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const code = makeInviteCode();
    try {
      const rows = await sql<{ id: string | number; invite_code: string }>(
        `insert into friend_leagues (name, owner_user_id, invite_code)
         values ($1, $2, $3)
         returning id, invite_code`,
        [trimmed, userId, code],
      );
      const id = asNumber(rows[0]!.id);
      await sql(
        `insert into friend_league_members (league_id, user_id) values ($1, $2)`,
        [id, userId],
      );
      return { id, name: trimmed, inviteCode: code, inviteLink: inviteLink(code) };
    } catch {
      // Retry on invite-code collision.
    }
  }
  throw new LeagueError("Could not create a league invite code", 500);
}

export async function joinFriendLeague(userId: number, code: string) {
  const normalized = code.trim().toUpperCase();
  const leagues = await sql<{ id: string | number; name: string; invite_code: string }>(
    "select id, name, invite_code from friend_leagues where invite_code = $1",
    [normalized],
  );
  const league = leagues[0];
  if (!league) throw new LeagueError("That invite code is not valid", 404);
  await sql(
    `insert into friend_league_members (league_id, user_id)
     values ($1, $2)
     on conflict do nothing`,
    [asNumber(league.id), userId],
  );
  return { id: asNumber(league.id), name: league.name, inviteCode: league.invite_code };
}

export async function leaveFriendLeague(userId: number, leagueId: number) {
  const leagues = await sql<{ owner_user_id: string | number }>(
    "select owner_user_id from friend_leagues where id = $1",
    [leagueId],
  );
  if (!leagues[0]) throw new LeagueError("League not found", 404);
  await sql("delete from friend_league_members where league_id = $1 and user_id = $2", [
    leagueId,
    userId,
  ]);
  const remaining = await sql<{ cnt: string | number }>(
    "select count(*) as cnt from friend_league_members where league_id = $1",
    [leagueId],
  );
  if (asNumber(remaining[0]?.cnt ?? 0) === 0) {
    await sql("delete from friend_leagues where id = $1", [leagueId]);
  } else if (asNumber(leagues[0].owner_user_id) === userId) {
    const next = await sql<{ user_id: string | number }>(
      `select user_id from friend_league_members
       where league_id = $1
       order by joined_at asc
       limit 1`,
      [leagueId],
    );
    if (next[0]) {
      await sql("update friend_leagues set owner_user_id = $2 where id = $1", [
        leagueId,
        asNumber(next[0].user_id),
      ]);
    }
  }
}

export async function listFriendLeagues(userId: number) {
  const rows = await sql<{
    id: string | number;
    name: string;
    invite_code: string;
    owner_user_id: string | number;
    members: string | number;
  }>(
    `select l.id, l.name, l.invite_code, l.owner_user_id,
            (select count(*) from friend_league_members m where m.league_id = l.id) as members
     from friend_leagues l
     join friend_league_members mine on mine.league_id = l.id and mine.user_id = $1
     order by l.created_at desc`,
    [userId],
  );
  return rows.map((row) => ({
    id: asNumber(row.id),
    name: row.name,
    inviteCode: row.invite_code,
    inviteLink: inviteLink(row.invite_code),
    owner: asNumber(row.owner_user_id) === userId,
    members: asNumber(row.members),
  }));
}

export async function readFriendLeague(leagueId: number, viewerId: number | null) {
  const leagues = await sql<{
    id: string | number;
    name: string;
    invite_code: string;
    owner_user_id: string | number;
  }>("select id, name, invite_code, owner_user_id from friend_leagues where id = $1", [leagueId]);
  const league = leagues[0];
  if (!league) return null;
  if (viewerId != null) {
    const member = await sql(
      "select 1 from friend_league_members where league_id = $1 and user_id = $2",
      [leagueId, viewerId],
    );
    if (!member[0]) return null;
  }
  const rows = await sql<{
    user_id: string | number;
    nickname: string;
    display_name: string;
    is_bot: boolean;
    avatar_seed: string | null;
    total_value: string | number;
    pnl_pct: string | number;
  }>(
    `select s.user_id, s.nickname, s.display_name, s.is_bot, s.avatar_seed, s.total_value, s.pnl_pct
     from friend_league_members m
     join trader_standings s on s.user_id = m.user_id
     where m.league_id = $1
     order by s.pnl_pct desc, s.created_at asc`,
    [leagueId],
  );
  return {
    id: asNumber(league.id),
    name: league.name,
    inviteCode: league.invite_code,
    inviteLink: inviteLink(league.invite_code),
    ownerUserId: asNumber(league.owner_user_id),
    rows: rows.map((row, index) => ({
      rank: index + 1,
      userId: asNumber(row.user_id),
      nickname: row.nickname,
      displayName: row.display_name,
      isBot: row.is_bot,
      avatarSeed: row.avatar_seed,
      totalValue: asNumber(row.total_value),
      returnPct: asNumber(row.pnl_pct),
    })),
  };
}

export async function readFriendLeagueByCode(code: string) {
  const rows = await sql<{ id: string | number; name: string; invite_code: string }>(
    "select id, name, invite_code from friend_leagues where invite_code = $1",
    [code.trim().toUpperCase()],
  );
  return rows[0]
    ? { id: asNumber(rows[0].id), name: rows[0].name, inviteCode: rows[0].invite_code }
    : null;
}
